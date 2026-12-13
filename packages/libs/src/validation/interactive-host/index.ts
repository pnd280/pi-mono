import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fauxProvider } from "@earendil-works/pi-ai";
import {
  AgentSessionRuntime,
  createAgentSession,
  DefaultResourceLoader,
  initTheme,
  InteractiveMode,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionServices,
  type CreateAgentSessionRuntimeFactory,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionError,
  type ReadonlyFooterDataProvider,
  type SessionStartEvent,
  type TuiMode
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Container,
  type ScrollView,
  type TUI,
  type Terminal,
  type TuiAltScreen,
  type TuiMainScreen
} from "@earendil-works/pi-tui";
import { onTestFinished, vi } from "vite-plus/test";

import { isolateEnvironment } from "../pi-process/environment.ts";

type NativeComponent = Component & { dispose?(): void };

type FixtureHost = {
  session: AgentSession;
  ui: TUI;
  renderer: TuiAltScreen | TuiMainScreen;
  switchTuiMode(mode: TuiMode, restoreProgress?: boolean, startRenderer?: boolean): boolean;
  resetExtensionUI(): void;
  documentContainer: Container;
  fullscreenLayoutRoot: Component;
  mountInteractiveTui(tui: TUI, components: Component[]): void;
  extensionWidgetsAbove: Map<string, NativeComponent>;
  extensionWidgetsBelow: Map<string, NativeComponent>;
  widgetContainerAbove: Container;
  widgetContainerBelow: Container;
  editor: Component;
  editorContainer: Container;
  statusContainer: Container;
  pendingMessagesContainer: Container;
  footerContainer: Container;
  customFooter: NativeComponent | undefined;
  footerDataProvider: ReadonlyFooterDataProvider & { dispose(): void };
  createExtensionUIContext(): ExtensionContext["ui"];
  setupAutocompleteProvider(): void;
  setupKeyHandlers(): void;
  setupEditorSubmitHandler(): void;
  rebindCurrentSession(): Promise<void>;
  getUserInput(): Promise<string>;
  clearExtensionWidgets(): void;
  renderWidgets(): void;
  setExtensionFooter: ExtensionContext["ui"]["setFooter"];
  handleReloadCommand(): Promise<void>;
  showExtensionError(extensionPath: string, error: string, stack?: string): void;
  showError(message: string): void;
};

async function bindExtensions(session: AgentSession, uiContext: ExtensionContext["ui"]) {
  const errors: ExtensionError[] = [];
  const unsubscribe = session.extensionRunner.onError((error) => errors.push(error));

  try {
    await session.bindExtensions({ uiContext, mode: "tui" });
  } finally {
    unsubscribe();
  }

  if (errors.length)
    throw new AggregateError(
      errors.map(({ extensionPath, event, error }) => `${extensionPath} (${event}): ${error}`),
      "Extension handlers failed while binding."
    );
}

export function headlessTerminal() {
  return {
    columns: 80,
    rows: 24,
    kittyProtocolActive: false,
    async drainInput() {},
    setProgress() {},
    setProgramStatus() {},
    start() {},
    stop() {},
    write() {},
    moveBy() {},
    hideCursor() {},
    showCursor() {},
    clearLine() {},
    clearFromCursor() {},
    clearScreen() {},
    setTitle() {}
  } satisfies Terminal;
}

export async function hostFixture(
  factories: ((pi: ExtensionAPI) => void)[] = [],
  tuiMode: TuiMode = "regular"
) {
  const directory = await mkdtemp(join(tmpdir(), "pi-interactive-host-"));
  const agentDir = join(directory, "agent");
  const resources: { session?: AgentSession; host?: FixtureHost } = {};
  let replacementErrors: string[] | undefined;
  let stopped = false;
  const loopFailures: unknown[] = [];
  const isStopped = () => stopped;

  const dispose = async () => {
    stopped = true;
    const steps = [
      () => resources.session?.abort(),
      () => resources.session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }),
      () => resources.host?.clearExtensionWidgets(),
      () => resources.host?.setExtensionFooter(undefined),
      () => resources.host?.footerDataProvider.dispose(),
      () => resources.host?.ui.stop(),
      () => resources.session?.dispose(),
      () => rm(directory, { recursive: true, force: true }),
      () => vi.unstubAllEnvs()
    ];
    const errors: unknown[] = [...loopFailures];

    for (const step of steps) {
      try {
        await step();
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length) throw new AggregateError(errors, "Host fixture cleanup failed.");
  };

  let ready = false;

  try {
    isolateEnvironment(directory);
    const settingsManager = SettingsManager.inMemory();
    const modelRuntime = await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: null,
      modelsStorePath: join(agentDir, "models-store.json"),
      refreshOnCreate: false,
      allowModelNetwork: false
    });

    const createSession = async (
      cwd: string,
      sessionManager: SessionManager,
      sessionStartEvent?: SessionStartEvent
    ) => {
      const loader = new DefaultResourceLoader({
        cwd,
        agentDir,
        settingsManager,
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        extensionFactories: factories
      });
      await loader.reload();
      const { errors } = loader.getExtensions();

      if (errors.length)
        throw new AggregateError(
          errors.map(({ path, error }) => `${path}: ${error}`),
          "Extensions failed to load."
        );

      const created = await createAgentSession({
        cwd,
        agentDir,
        settingsManager,
        resourceLoader: loader,
        modelRuntime,
        sessionManager,
        ...(sessionStartEvent && { sessionStartEvent })
      });
      resources.session = created.session;
      const services: AgentSessionServices = {
        cwd,
        agentDir,
        modelRuntime,
        settingsManager,
        resourceLoader: loader,
        diagnostics: []
      };

      return { ...created, services, diagnostics: [] };
    };

    const initial = await createSession(directory, SessionManager.inMemory(directory));
    initTheme("dark");

    const createRuntime: CreateAgentSessionRuntimeFactory = ({
      cwd,
      sessionManager,
      sessionStartEvent
    }) => createSession(cwd, sessionManager, sessionStartEvent);
    const runtime = new AgentSessionRuntime(initial.session, initial.services, createRuntime);
    const terminal = headlessTerminal();
    const mode = new InteractiveMode(runtime, {
      terminal,
      tuiMode
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, slop/no-chained-type-assertions
    const host = mode as unknown as FixtureHost;
    resources.host = host;
    const viewportUrl = new URL(
      "./modes/interactive/chat-viewport.js",
      import.meta.resolve("@earendil-works/pi-coding-agent")
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const viewportModule = (await import(viewportUrl.href)) as {
      createChatViewport(options: Record<string, Component>): {
        root: Component;
        transcript: ScrollView;
      };
    };
    const containers = {
      document: host.documentContainer,
      pendingMessages: host.pendingMessagesContainer,
      status: host.statusContainer,
      widgetsAbove: host.widgetContainerAbove,
      editor: host.editorContainer,
      widgetsBelow: host.widgetContainerBelow,
      footer: host.footerContainer
    };
    const viewport = viewportModule.createChatViewport(containers);
    host.fullscreenLayoutRoot = viewport.root;
    host.mountInteractiveTui(host.renderer, Object.values(containers));
    const views: Component[] = [];
    const createExtensionUIContext = host.createExtensionUIContext.bind(host);

    host.createExtensionUIContext = () => {
      const created = createExtensionUIContext();
      const custom = created.custom.bind(created);

      created.custom = (factory, options) =>
        custom(async (...args) => {
          const view = await factory(...args);
          views.push(view);

          return view;
        }, options);

      return created;
    };

    const ui = host.createExtensionUIContext();
    const extensionErrors: string[] = [];
    const showExtensionError = host.showExtensionError.bind(host);

    host.showExtensionError = (extensionPath, error, stack) => {
      extensionErrors.push(`${extensionPath}: ${error}`);
      replacementErrors?.push(`${extensionPath}: ${error}`);
      showExtensionError(extensionPath, error, stack);
    };

    const showError = host.showError.bind(host);

    host.showError = (message) => {
      replacementErrors?.push(message);
      showError(message);
    };

    const replace = async <T>(action: () => Promise<T>): Promise<T> => {
      const errors: string[] = [];
      replacementErrors = errors;

      try {
        const result = await action();
        errors.push(
          ...runtime.session.resourceLoader
            .getExtensions()
            .errors.map(({ path, error }) => `${path}: ${error}`)
        );

        if (errors.length) throw new Error(`Pi reported errors:\n${errors.join("\n")}`);

        return result;
      } finally {
        replacementErrors = undefined;
      }
    };

    ready = true;

    return {
      host,
      ui,
      get session() {
        return runtime.session;
      },
      modelRuntime,
      directory,
      agentDir,
      terminal,
      transcript: viewport.transcript,
      views,
      extensionErrors,
      async bind() {
        await bindExtensions(runtime.session, ui);
        host.setupAutocompleteProvider();
      },
      async start({ submit = false }: { submit?: boolean } = {}) {
        Reflect.set(host, "isInitialized", true);
        host.setupKeyHandlers();
        host.setupEditorSubmitHandler();
        await replace(() => host.rebindCurrentSession());

        let input: ((data: string) => void) | undefined;
        const started: Terminal = terminal;

        started.start = (onInput) => {
          input = onInput;
        };

        host.ui.setFocus(host.editor);
        host.ui.start();
        const prompts: Promise<void>[] = [];

        if (submit)
          void (async () => {
            while (!isStopped()) {
              const text = await host.getUserInput();
              if (isStopped()) return;
              const prompt = runtime.session.prompt(text);
              prompts.push(prompt);
              await prompt;
            }
          })().catch((error: unknown) => {
            if (!stopped) loopFailures.push(error);
          });

        return {
          send: (data: string) => {
            if (!input) throw new Error("The renderer has not started.");
            input(data);
          },
          prompts
        };
      },
      newSession: () => replace(() => runtime.newSession()),
      resume: (sessionPath: string) => replace(() => runtime.switchSession(sessionPath)),
      reload: () => replace(() => host.handleReloadCommand()),
      dispose
    };
  } finally {
    if (!ready) await dispose();
  }
}

export async function inputHostFixture(tuiMode: TuiMode = "fullscreen") {
  const fixture = await hostFixture([], tuiMode);
  onTestFinished(fixture.dispose);
  const faux = fauxProvider({ provider: "interactive-input", models: [{ id: "offline" }] });
  fixture.modelRuntime.registerNativeProvider(faux.provider);
  await fixture.session.setModel(faux.models[0]);

  const { send } = await fixture.start();

  return {
    ui: fixture.ui,
    get presentation() {
      return fixture.views.at(-1);
    },
    send
  };
}
