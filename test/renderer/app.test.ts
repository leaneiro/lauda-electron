// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { LaudaAPI } from "../../src/preload/bridge";
import type { InitialState } from "../../src/shared/ipc";
import { defaultSettings } from "../../src/shared/settings";

// What jsdom lacks and the window's parts use as they are made.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
  },
);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }));
HTMLCanvasElement.prototype.getContext = () => null;

// The window's page starts as its script loads, against a main process that
// keeps the order of what the page asks for and listens to.
const steps: string[] = [];
let listening: () => void = () => {};
const saysItListens = new Promise<void>((resolve) => (listening = resolve));
const state: InitialState = {
  platform: "darwin",
  locale: "en",
  settings: defaultSettings,
  version: "1.0.0",
  gitHash: "test",
  windowControlsWidth: 0,
};
window.lauda = {
  invoke: (async (channel: string) => {
    steps.push(`asks ${channel}`);
    if (channel === "window:listening") listening();
    return channel === "app:init" ? state : undefined;
  }) as LaudaAPI["invoke"],
  on: (channel) => {
    steps.push(`listens to ${channel}`);
    return () => {};
  },
  pathForFile: () => "",
};
document.body.innerHTML = '<header id="titlebar"></header><main id="documents"></main>';
// Loaded here rather than in the test: it brings the whole window with it,
// which takes seconds on a busy machine.
await import("../../src/renderer/app");

it("the page says it listens only once it listens for what opens documents", async () => {
  await saysItListens;
  const told = steps.indexOf("asks window:listening");
  for (const channel of ["workspace:open", "workspace:select", "menu:command"]) {
    expect(steps.indexOf(`listens to ${channel}`)).toBeGreaterThan(-1);
    expect(steps.indexOf(`listens to ${channel}`)).toBeLessThan(told);
  }
});
