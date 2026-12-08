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

it("the page says it listens only once it listens for what opens documents", async () => {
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
  const lauda: LaudaAPI = {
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
  window.lauda = lauda;
  document.body.innerHTML = '<header id="titlebar"></header><main id="documents"></main>';

  await import("../../src/renderer/app");
  await saysItListens;

  const told = steps.indexOf("asks window:listening");
  for (const channel of ["workspace:open", "workspace:select", "menu:command"]) {
    expect(steps.indexOf(`listens to ${channel}`)).toBeGreaterThan(-1);
    expect(steps.indexOf(`listens to ${channel}`)).toBeLessThan(told);
  }
});
