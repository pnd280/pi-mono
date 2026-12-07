import { expect, it, vi } from "vite-plus/test";

import { defaultLayout } from "../src/layout.ts";
import { coordinatorFor, plain, widgetHost } from "./fixture.ts";

it("moves/hides intact native instances without taking over replacement, removal, or disposal", async () => {
  const fixture = await widgetHost();
  const { host, ui } = fixture;
  const disposal = vi.fn();
  const factory = vi.fn(() => ({
    render: () => ["ONE", "TWO"],
    invalidate: vi.fn(),
    dispose: disposal
  }));
  ui.setWidget("native", factory);
  ui.setStatus("native", "STATUS");
  const component = host.extensionWidgetsAbove.get("native");
  const coordinator = coordinatorFor(fixture);

  const layout = defaultLayout();
  layout.footer = [["widget:native", "separator", "status:native"]];
  layout.hidden = [
    "builtin:cwd",
    "builtin:git-branch",
    "builtin:session-title",
    "builtin:tokens",
    "builtin:context",
    "builtin:model"
  ];
  coordinator.apply(layout);
  expect(plain(host.widgetContainerAbove.render(80))).toBe("");
  const footer = host.footerContainer.render(80);
  expect(footer).toHaveLength(2);
  for (const content of ["ONE", "TWO", "STATUS"]) expect(plain(footer)).toContain(content);
  expect(host.extensionWidgetsAbove.get("native")).toBe(component);
  expect(factory).toHaveBeenCalledTimes(1);
  expect(disposal).not.toHaveBeenCalled();

  for (const mode of ["fullscreen", "regular"] as const) {
    expect(host.switchTuiMode(mode, false, false)).toBe(true);
    expect(plain(host.footerContainer.render(80))).toContain("ONE");
    expect(host.extensionWidgetsAbove.get("native")).toBe(component);
    expect(factory).toHaveBeenCalledOnce();
    expect(disposal).not.toHaveBeenCalled();
  }

  layout.footer = [];
  layout.hidden.push("widget:native", "status:native");
  coordinator.apply(layout);
  expect(plain(host.footerContainer.render(80))).toBe("");
  expect(disposal).not.toHaveBeenCalled();
  ui.setWidget("native", ["replacement"], { placement: "belowEditor" });
  expect(disposal).toHaveBeenCalledTimes(1);
  expect(plain(host.widgetContainerAbove.render(80))).toBe("");
  ui.setWidget("native", undefined);
  expect(host.extensionWidgetsAbove.has("native")).toBe(false);
  expect(host.extensionWidgetsBelow.has("native")).toBe(false);
  ui.setWidget("native", ["registered again"]);
  expect(plain(host.widgetContainerAbove.render(80))).toBe("");
  layout.hidden = layout.hidden.filter((id) => id !== "widget:native");
  layout.belowEditor = [["widget:native"]];
  coordinator.apply(layout);
  expect(plain(host.widgetContainerBelow.render(80))).toContain("registered again");
});

it("diagnoses both footer ownership orders and leaves later owners untouched on teardown", async () => {
  const fixture = await widgetHost();
  const { host, ui } = fixture;
  const competitor = { render: () => ["OTHER"], invalidate() {}, dispose: vi.fn() };

  ui.setFooter(() => competitor);
  expect(() => coordinatorFor(fixture)).toThrow("footer conflict");
  expect(competitor.dispose).not.toHaveBeenCalled();
  ui.setFooter(undefined);
  const warn = vi.fn();
  const coordinator = coordinatorFor(fixture, warn);
  ui.setFooter(() => competitor);
  coordinator.dispose();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("footer conflict"));
  expect(host.customFooter).toBe(competitor);
  expect(competitor.dispose).toHaveBeenCalledTimes(1);
});

it("leaves later hooks installed while retained coordinator callbacks return to native behavior", async () => {
  const fixture = await widgetHost();
  const coordinator = coordinatorFor(fixture);
  const retained = fixture.host.renderWidgets.bind(fixture.host);
  const laterOwner = vi.fn(() => retained());
  fixture.host.renderWidgets = laterOwner;

  fixture.ui.setWidget("before", ["NATIVE BEFORE TEARDOWN"]);
  fixture.host.widgetContainerAbove.addChild({ render: () => ["LATER ABOVE"], invalidate() {} });
  fixture.host.widgetContainerBelow.clear();
  fixture.host.widgetContainerBelow.addChild({ render: () => ["LATER BELOW"], invalidate() {} });
  coordinator.dispose();
  const above = plain(fixture.host.widgetContainerAbove.render(80));
  expect(above).toContain("NATIVE BEFORE TEARDOWN");
  expect(above).toContain("LATER ABOVE");
  expect(plain(fixture.host.widgetContainerBelow.render(80))).toBe("LATER BELOW");
  fixture.ui.setWidget("after", ["NATIVE AFTER TEARDOWN"]);
  expect(Object.getOwnPropertyDescriptor(fixture.host, "renderWidgets")?.value).toBe(laterOwner);
  expect(laterOwner).toHaveBeenCalled();
  expect(plain(fixture.host.widgetContainerAbove.render(80))).toContain("NATIVE AFTER TEARDOWN");
});
