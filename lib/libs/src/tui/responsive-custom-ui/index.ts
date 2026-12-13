import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  isFocusable,
  type Component,
  type Focusable,
  type OverlayOptions
} from "@earendil-works/pi-tui";

type HostArguments = Parameters<Parameters<ExtensionContext["ui"]["custom"]>[0]>;

type LogicalComponent = Component & Partial<Focusable> & { dispose?(): void };

type ResponsiveCustomUIOptions = {
  ui: Pick<ExtensionContext["ui"], "custom">;
  signal: AbortSignal;
  useOverlay(tui: HostArguments[0]): boolean;
  overlayOptions?: OverlayOptions;
  onTransition?(): void;
  create(
    tui: HostArguments[0],
    theme: HostArguments[1],
    keys: HostArguments[2],
    close: () => void
  ): LogicalComponent;
};

export async function openResponsiveCustomUI(options: ResponsiveCustomUIOptions): Promise<void> {
  if (options.signal.aborted) return;
  let closed = false;

  let finishPresentation = () => {};

  let view: LogicalComponent | undefined;

  const close = () => {
    closed = true;
    finishPresentation();
  };

  const active = () => !closed;
  options.signal.addEventListener("abort", close, { once: true });
  let overlay = false;

  try {
    while (active()) {
      const presentation: { remount: boolean; nextOverlay: boolean } = {
        remount: false,
        nextOverlay: overlay
      };
      let settled = false;
      let focused = false;

      await options.ui.custom<void>(
        (tui, theme, keys, done) => {
          const finish = () => {
            if (settled) return;
            settled = true;
            done();
          };

          finishPresentation = finish;
          view ??= options.create(tui, theme, keys, close);
          const currentView = view;

          const checkLayout = () => {
            presentation.nextOverlay = options.useOverlay(tui);

            if (presentation.nextOverlay === overlay) return;
            presentation.remount = true;
            options.onTransition?.();
            queueMicrotask(finish);
          };

          checkLayout();
          if (closed) queueMicrotask(close);

          const adapter: Component & Focusable & { dispose(): void } = {
            render: (width) => {
              if (settled || closed) return [];
              checkLayout();

              return presentation.remount ? [] : currentView.render(width);
            },
            handleInput: (data) => {
              if (!settled && !closed && !presentation.remount) currentView.handleInput?.(data);
            },
            handleMouse: (event) =>
              settled || closed || presentation.remount
                ? undefined
                : currentView.handleMouse?.(event),
            invalidate: () => {
              if (!settled && !closed) currentView.invalidate();
            },
            get wantsKeyRelease() {
              return currentView.wantsKeyRelease ?? false;
            },
            get capturesViewportInput() {
              return currentView.capturesViewportInput ?? false;
            },
            get focused() {
              return !settled && !closed && focused;
            },
            set focused(value: boolean) {
              focused = value;
              if (!settled && !closed && isFocusable(currentView)) currentView.focused = value;
            },
            dispose: () => {
              if (!settled) close();
            }
          };

          return adapter;
        },
        {
          overlay,
          ...(options.overlayOptions === undefined
            ? {}
            : { overlayOptions: options.overlayOptions })
        }
      );
      if (!presentation.remount) break;
      overlay = presentation.nextOverlay;
    }
  } finally {
    closed = true;
    options.signal.removeEventListener("abort", close);
    view?.dispose?.();
  }
}
