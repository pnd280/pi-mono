import { stripTerminalSequences, type Component } from "@earendil-works/pi-tui";
import { hostFixture } from "@pi-mono/libs/validation/interactive-host";
import { STEP_TIMEOUT_MS } from "@pi-mono/libs/validation/pi-process";
import { expect, onTestFinished, vi } from "vite-plus/test";

import { WidgetCoordinator } from "../src/coordinator.ts";

type Fixture = Awaited<ReturnType<typeof hostFixture>>;

export const plain = (lines: readonly string[]) => lines.map(stripTerminalSequences).join("\n");

export async function widgetHost(...args: Parameters<typeof hostFixture>): Promise<Fixture> {
  const fixture = await hostFixture(...args);
  onTestFinished(() => fixture.dispose());

  return fixture;
}

export function select(menu: Component, label: string): void {
  const selected = new RegExp(`^\\s*→ ${label}(\\s|$)`, "m");
  for (let index = 0; index < 10 && !selected.test(plain(menu.render(200))); index++)
    menu.handleInput?.("\x1b[B");
  expect(plain(menu.render(200))).toMatch(selected);
}

export function coordinatorFor({ host, ui }: Fixture, warn = vi.fn()): WidgetCoordinator {
  const coordinator = new WidgetCoordinator(host, () => ui.theme, warn, vi.fn());
  onTestFinished(() => coordinator.dispose());

  return coordinator;
}

export function openMenu({ session, host }: Fixture) {
  const runner = session.extensionRunner;
  const editor = host.editorContainer.children[0];
  const abort = new AbortController();
  const opening = runner
    .getCommand("widgets")
    ?.handler("", { ...runner.createCommandContext(), signal: abort.signal });
  onTestFinished(async () => {
    abort.abort();
    await opening;
  });

  const mounted = () =>
    vi.waitFor(
      () => {
        const menu = host.editorContainer.children[0];
        if (!menu || menu === editor) throw new Error("The /widgets menu is not mounted.");

        return menu;
      },
      { interval: 1, timeout: STEP_TIMEOUT_MS }
    );

  return { editor, opening, abort, mounted };
}
