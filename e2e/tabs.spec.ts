import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { clickMenu, forceQuit, launch, previewFrame } from "./launch";

const nameOf = (number: number) => `${String(number).padStart(2, "0")}.md`;

function numberedFiles(count: number, text = (name: string) => `# ${name}\n`): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => nameOf(index + 1)).map((name) => [name, text(name)]),
  );
}

const longText = (name: string) =>
  `# ${name}\n\n${Array.from({ length: 150 }, (_, index) => `Paragraph ${index + 1} of ${name}.`).join("\n\n")}\n`;

const tabs = (window: Page) => window.locator(".tab");
const selectedTitle = (window: Page) => window.locator(".tab.is-selected .tab-title");
const strip = (window: Page) => window.locator(".tab-strip");

interface Span {
  left: number;
  right: number;
}

interface TabSpan extends Span {
  name: string;
  title: string;
  selected: boolean;
}

interface StripSnapshot {
  strip: Span;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  tabs: TabSpan[];
}

function snapshot(window: Page): Promise<StripSnapshot | null> {
  return window.evaluate(() => {
    const element = document.querySelector(".tab-strip");
    if (!element) return null;
    const shown = element.getBoundingClientRect();
    return {
      strip: { left: shown.left, right: shown.right },
      scrollLeft: element.scrollLeft,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      tabs: [...document.querySelectorAll(".tab")].map((tab) => {
        const box = tab.getBoundingClientRect();
        return {
          name: tab.getAttribute("aria-label") ?? "",
          title: tab.querySelector(".tab-title")?.textContent?.trim() ?? "",
          selected: tab.classList.contains("is-selected"),
          left: box.left,
          right: box.right,
        };
      }),
    };
  });
}

async function settledSnapshot(window: Page): Promise<StripSnapshot> {
  let last = await snapshot(window);
  for (let read = 0; read < 30; read++) {
    await window.waitForTimeout(100);
    const now = await snapshot(window);
    if (now && JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  throw new Error("the tab strip never came to rest");
}

type Place = "whole" | "cut" | "out" | "missing";

function placeIn(shown: Span, tab: Span | undefined): Place {
  if (!tab) return "missing";
  if (tab.left >= shown.left - 0.5 && tab.right <= shown.right + 0.5) return "whole";
  if (tab.right <= shown.left + 0.5 || tab.left >= shown.right - 0.5) return "out";
  return "cut";
}

const findTab = (shot: StripSnapshot, name: string | null) =>
  shot.tabs.find((tab) => (name === null ? tab.selected : tab.name === name || tab.title === name));

const nameIn = (tab: TabSpan) => tab.name || tab.title;

async function placeOf(window: Page, name: string | null): Promise<Place> {
  const shot = await snapshot(window);
  return shot ? placeIn(shot.strip, findTab(shot, name)) : "missing";
}

async function gapsToEdges(window: Page, name: string): Promise<Span | null> {
  const shot = await settledSnapshot(window);
  const tab = findTab(shot, name);
  return tab ? { left: tab.left - shot.strip.left, right: shot.strip.right - tab.right } : null;
}

async function stripScrolls(window: Page): Promise<boolean> {
  const shot = await snapshot(window);
  return !!shot && shot.scrollWidth > shot.clientWidth + 1;
}

async function wholeTabs(window: Page): Promise<number> {
  const shot = await snapshot(window);
  return shot ? shot.tabs.filter((tab) => placeIn(shot.strip, tab) === "whole").length : -1;
}

async function evenTabWidth(window: Page): Promise<number> {
  const shot = await snapshot(window);
  const widths = shot?.tabs.map((tab) => tab.right - tab.left) ?? [];
  if (widths.length === 0) return -1;
  const narrowest = Math.min(...widths);
  return Math.max(...widths) - narrowest <= 0.5 ? narrowest : -1;
}

async function firstPastRightEdge(window: Page): Promise<string> {
  const shot = await settledSnapshot(window);
  const tab = shot.tabs.find((candidate) => candidate.right > shot.strip.right + 0.5);
  if (!tab) throw new Error("no tab past the strip's right edge");
  return nameIn(tab);
}

const stripScrollLeft = (window: Page) => strip(window).evaluate((element) => element.scrollLeft);

async function settledScrollLeft(window: Page): Promise<number> {
  let last = await stripScrollLeft(window);
  for (let read = 0; read < 20; read++) {
    await window.waitForTimeout(150);
    const now = await stripScrollLeft(window);
    if (now === last) return now;
    last = now;
  }
  return last;
}

async function rollStrip(window: Page, fraction: number): Promise<void> {
  await settledSnapshot(window);
  await strip(window).evaluate((element, fraction) => {
    element.scrollLeft = fraction * (element.scrollWidth - element.clientWidth);
  }, fraction);
}

async function cutAtRightEdge(window: Page, name: string): Promise<void> {
  const shot = await settledSnapshot(window);
  const tab = findTab(shot, name);
  if (!tab) throw new Error(`no tab ${name}`);
  const pixels = tab.left + (tab.right - tab.left) * 0.75 - shot.strip.right;
  await strip(window).evaluate((element, pixels) => {
    element.scrollLeft += pixels;
  }, pixels);
  await expect.poll(() => placeOf(window, name)).toBe("cut");
}

function shownMiddle(window: Page, name: string, clearOfClose: boolean): Promise<{ x: number; y: number } | null> {
  return window.evaluate(
    ({ name, clearOfClose }) => {
      const shown = document.querySelector(".tab-strip")?.getBoundingClientRect();
      const tab = [...document.querySelectorAll(".tab")].find(
        (candidate) =>
          candidate.getAttribute("aria-label") === name ||
          candidate.querySelector(".tab-title")?.textContent?.trim() === name,
      );
      if (!shown || !tab) return null;
      const box = tab.getBoundingClientRect();
      let left = Math.max(box.left, shown.left);
      let right = Math.min(box.right, shown.right);
      const close = tab.querySelector(".tab-close")?.getBoundingClientRect();
      if (clearOfClose && close && close.width > 0 && close.right > left && close.left < right) {
        if (close.left - left >= right - close.right) right = close.left;
        else left = close.right;
      }
      return right - left >= 1 ? { x: (left + right) / 2, y: (box.top + box.bottom) / 2 } : null;
    },
    { name, clearOfClose },
  );
}

async function hoverTab(window: Page, name: string): Promise<void> {
  await settledSnapshot(window);
  const over = await shownMiddle(window, name, false);
  if (!over) throw new Error(`${name} is not in the strip's view`);
  await window.mouse.move(over.x, over.y);
  await window.waitForTimeout(200);
}

async function clickShownPart(window: Page, name: string, button: "left" | "middle" = "left"): Promise<void> {
  await hoverTab(window, name);
  const at = await shownMiddle(window, name, button === "left");
  if (!at) throw new Error(`${name} has no part in view to click`);
  await window.mouse.click(at.x, at.y, { button });
}

async function grabPoint(window: Page, name: string): Promise<{ x: number; y: number }> {
  await hoverTab(window, name);
  const at = await shownMiddle(window, name, true);
  if (!at) throw new Error(`${name} has no part in view to press`);
  await window.mouse.move(at.x, at.y);
  return at;
}

function pressTabShortcut(app: ElectronApplication, backwards: boolean): Promise<void> {
  return app.evaluate(({ BrowserWindow }, shift) => {
    const input = { type: "keyDown", key: "Tab", control: true, shift, alt: false, meta: false };
    BrowserWindow.getAllWindows()[0]?.webContents.emit("before-input-event", { preventDefault() {} }, input);
  }, backwards);
}

async function stepTo(app: ElectronApplication, window: Page, name: string, backwards = false): Promise<void> {
  await pressTabShortcut(app, backwards);
  await expect(selectedTitle(window)).toHaveText(name);
}

async function startAtThird(app: ElectronApplication, window: Page): Promise<void> {
  for (const name of ["01.md", "02.md", "03.md"]) await stepTo(app, window, name);
}

function sendCommand(app: ElectronApplication, name: string): Promise<void> {
  return app.evaluate(({ BrowserWindow }, name) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send("menu:command", { name });
  }, name);
}

function answerOpenWith(app: ElectronApplication, path: string): Promise<void> {
  return app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
  }, path);
}

const windowWidth = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getSize()[0] ?? 0);

async function resizeWindow(app: ElectronApplication, window: Page, width: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, width) => {
    BrowserWindow.getAllWindows()[0]?.setSize(width, 800);
  }, width);
  await expect.poll(() => window.evaluate((width) => Math.abs(globalThis.innerWidth - width) <= 40, width)).toBe(true);
}

async function openTwenty(text?: (name: string) => string) {
  const launched = await launch({ files: numberedFiles(20, text) });
  await expect(tabs(launched.window)).toHaveCount(20);
  await expect.poll(() => stripScrolls(launched.window)).toBe(true);
  return launched;
}

const textScrollTop = (window: Page) =>
  window.locator(".document:not([hidden]) .cm-scroller").evaluate((element) => element.scrollTop);

async function wheelToEnd(window: Page): Promise<void> {
  for (let turn = 0; turn < 60; turn++) {
    const shot = await snapshot(window);
    if (shot && shot.scrollLeft >= shot.scrollWidth - shot.clientWidth - 1) return;
    await window.mouse.wheel(0, 200);
    await window.waitForTimeout(50);
  }
}

function titleBarLayout(window: Page) {
  return window.evaluate(() => {
    const span = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box ? { left: box.left, right: box.right } : { left: Number.NaN, right: Number.NaN };
    };
    const overlay = (
      navigator as unknown as { windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect } }
    ).windowControlsOverlay;
    const area = overlay?.visible ? overlay.getTitlebarAreaRect() : null;
    return {
      strip: span(".tab-strip"),
      controls: span(".toolbar-right"),
      menu: span(".menu-button"),
      area: area ? { left: area.x, right: area.x + area.width } : { left: Number.NaN, right: Number.NaN },
    };
  });
}

const macWindowButtonsEnd = 72;

async function expectStripClearOfControls(window: Page): Promise<void> {
  await settledSnapshot(window);
  const layout = await titleBarLayout(window);
  expect(layout.strip.right).toBeLessThanOrEqual(layout.controls.left + 0.5);
  if (process.platform === "darwin") {
    expect(layout.strip.left).toBeGreaterThanOrEqual(macWindowButtonsEnd);
  } else {
    expect(layout.strip.left).toBeGreaterThanOrEqual(layout.menu.right - 0.5);
    expect(layout.strip.right).toBeLessThanOrEqual(layout.area.right + 0.5);
  }

  const tabHitsOutsideTheStrip = await window.evaluate(() => {
    const shown = document.querySelector(".tab-strip")?.getBoundingClientRect();
    const row = document.querySelector(".tab")?.getBoundingClientRect();
    if (!shown || !row) return -1;
    let hits = 0;
    for (const y of [row.top + 2, (row.top + row.bottom) / 2, row.bottom - 2]) {
      for (let x = 0; x < globalThis.innerWidth; x += 2) {
        if (x >= shown.left && x <= shown.right) continue;
        if (document.elementFromPoint(x, y)?.closest(".tab")) hits++;
      }
    }
    return hits;
  });
  expect(tabHitsOutsideTheStrip).toBe(0);
}

test("TABS-01.1 tabs too many to fit at their narrowest scroll in the strip, every one of them in reach", async () => {
  test.slow();
  const { app, window, folder } = await openTwenty();
  const wide = await windowWidth(app);
  await expect.poll(() => evenTabWidth(window)).toBeGreaterThan(0);
  const narrowest = await evenTabWidth(window);

  await resizeWindow(app, window, 700);
  await expect.poll(() => stripScrolls(window)).toBe(true);
  await expect.poll(() => evenTabWidth(window)).toBeGreaterThanOrEqual(narrowest - 0.5);
  await settledSnapshot(window);
  const shown = await wholeTabs(window);
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(20);
  await rollStrip(window, 0);
  await expect.poll(() => placeOf(window, "01.md")).toBe("whole");
  await rollStrip(window, 1);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");

  const extra = join(folder, "21.md");
  writeFileSync(extra, "# 21.md\n");
  await answerOpenWith(app, extra);
  await clickMenu(app, "File", "Open…");
  await expect(tabs(window)).toHaveCount(21);
  await expect.poll(() => evenTabWidth(window)).toBeGreaterThanOrEqual(narrowest - 0.5);

  await resizeWindow(app, window, wide);
  for (let open = 21; open > 1 && (await stripScrolls(window)); open--) {
    await clickMenu(app, "File", "Close");
    await expect(tabs(window)).toHaveCount(open - 1);
    await window.waitForTimeout(300);
  }
  const remaining = await tabs(window).count();
  await expect.poll(() => stripScrolls(window)).toBe(false);
  await expect.poll(() => wholeTabs(window)).toBe(remaining);

  await resizeWindow(app, window, 700);
  await expect.poll(() => stripScrolls(window)).toBe(true);
  await resizeWindow(app, window, wide);
  await expect.poll(() => stripScrolls(window)).toBe(false);
  await expect.poll(() => wholeTabs(window)).toBe(remaining);
  await forceQuit(app);
});

test("TABS-01.2 the strip scrolls to the tab that becomes active", async () => {
  test.slow();
  const { app, window, folder } = await openTwenty();

  await stepTo(app, window, "01.md");
  await expect.poll(() => placeOf(window, "01.md")).toBe("whole");
  for (let number = 2; number <= 20; number++) {
    const name = nameOf(number);
    await stepTo(app, window, name);
    await expect.poll(() => placeOf(window, name)).toBe("whole");
  }
  await stepTo(app, window, "01.md");
  await expect.poll(() => placeOf(window, "01.md")).toBe("whole");
  await stepTo(app, window, "20.md", true);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");

  await rollStrip(window, 0);
  const beyond = await firstPastRightEdge(window);
  await cutAtRightEdge(window, beyond);
  await clickShownPart(window, beyond);
  await expect(selectedTitle(window)).toHaveText(beyond);
  await expect.poll(() => placeOf(window, beyond)).toBe("whole");

  await rollStrip(window, 0);
  await sendCommand(app, "new");
  await expect(selectedTitle(window)).toHaveText("Untitled");
  await expect.poll(() => placeOf(window, null)).toBe("whole");

  const notes = join(folder, "notas.md");
  writeFileSync(notes, "# Notas\n");
  await answerOpenWith(app, notes);
  await rollStrip(window, 0);
  await clickMenu(app, "File", "Open…");
  await expect(selectedTitle(window)).toHaveText("notas.md");
  await expect.poll(() => placeOf(window, null)).toBe("whole");

  await rollStrip(window, 0);
  await clickShownPart(window, "03.md");
  await expect(selectedTitle(window)).toHaveText("03.md");
  await rollStrip(window, 1);
  await expect.poll(() => placeOf(window, "03.md")).toBe("out");
  await clickMenu(app, "File", "Close");
  await expect.poll(() => placeOf(window, "03.md")).toBe("missing");
  await expect.poll(() => placeOf(window, null)).toBe("whole");
  await forceQuit(app);
});

test("TABS-01.2 a tab dragged along the strip becomes active and comes whole into view once let go", async () => {
  test.slow();
  const { app, window } = await openTwenty();
  await stepTo(app, window, "01.md");
  await expect.poll(() => stripScrollLeft(window)).toBe(0);

  const nudged = await firstPastRightEdge(window);
  await cutAtRightEdge(window, nudged);
  const press = await grabPoint(window, nudged);
  await window.mouse.down();
  await window.mouse.move(press.x - 5, press.y, { steps: 5 });
  await window.mouse.up();
  await expect(selectedTitle(window)).toHaveText(nudged);
  await expect.poll(() => placeOf(window, nudged)).toBe("whole");

  await rollStrip(window, 0);
  const landing = await firstPastRightEdge(window);
  await cutAtRightEdge(window, landing);
  const shot = await settledSnapshot(window);
  const landingIndex = shot.tabs.findIndex((tab) => nameIn(tab) === landing);
  const neighbour = shot.tabs[landingIndex - 1];
  const dragged = neighbour ? nameIn(neighbour) : "";
  await expect.poll(() => placeOf(window, dragged)).toBe("whole");
  const from = await grabPoint(window, dragged);
  await window.mouse.down();
  await window.mouse.move(shot.strip.right - 2, from.y, { steps: 12 });
  await window.mouse.up();
  await expect(selectedTitle(window)).toHaveText(dragged);
  await expect.poll(() => placeOf(window, dragged)).toBe("whole");
  await forceQuit(app);
});

test("TABS-01.2 a tab made active in the middle of a drag comes whole into view once let go", async () => {
  test.slow();
  const { app, window } = await openTwenty();
  await stepTo(app, window, "01.md");
  await expect.poll(() => stripScrollLeft(window)).toBe(0);
  await expect.poll(() => placeOf(window, "20.md")).toBe("out");

  const first = await grabPoint(window, "01.md");
  await window.mouse.down();
  await window.mouse.move(first.x + 10, first.y, { steps: 5 });
  await pressTabShortcut(app, true);
  await expect(selectedTitle(window)).toHaveText("20.md");
  await window.mouse.up();
  await expect.poll(() => placeOf(window, null)).toBe("whole");

  await rollStrip(window, 0);
  await clickShownPart(window, "01.md");
  await expect(selectedTitle(window)).toHaveText("01.md");
  await expect.poll(() => stripScrollLeft(window)).toBe(0);
  await expect.poll(() => placeOf(window, "20.md")).toBe("out");
  const second = await grabPoint(window, "02.md");
  await window.mouse.down();
  await window.mouse.move(second.x + 10, second.y, { steps: 5 });
  await window.waitForTimeout(100);
  await sendCommand(app, "new");
  await expect(selectedTitle(window)).toHaveText("Untitled");
  await window.mouse.up();
  await expect(selectedTitle(window)).toHaveText("Untitled");
  await expect.poll(() => placeOf(window, null)).toBe("whole");
  await forceQuit(app);
});

test("TABS-01.3 the active tab stays whole in view as the strip's width changes", async () => {
  const { app, window } = await openTwenty();
  const wide = await windowWidth(app);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");

  await resizeWindow(app, window, 700);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");
  await resizeWindow(app, window, wide);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");

  await startAtThird(app, window);
  await expect.poll(() => stripScrollLeft(window)).toBe(0);
  await expect.poll(() => placeOf(window, "03.md")).toBe("whole");
  await clickShownPart(window, "01.md", "middle");
  await expect.poll(() => placeOf(window, "01.md")).toBe("missing");
  await clickShownPart(window, "02.md", "middle");
  await expect.poll(() => placeOf(window, "02.md")).toBe("missing");
  await expect(selectedTitle(window)).toHaveText("03.md");
  await expect.poll(() => placeOf(window, "03.md")).toBe("whole");
  await forceQuit(app);
});

test("TABS-02.1 the wheel and the trackpad over the strip move it sideways, never the active tab or the text", async () => {
  test.slow();
  const { app, window } = await openTwenty(longText);
  await startAtThird(app, window);
  await expect.poll(() => stripScrollLeft(window)).toBe(0);
  const preview = await previewFrame(window);
  await window.waitForTimeout(500);
  const textTop = await textScrollTop(window);
  const previewTop = await preview.evaluate(() => globalThis.scrollY);
  await hoverTab(window, "01.md");

  await window.mouse.wheel(0, 120);
  await expect.poll(() => stripScrollLeft(window)).toBeGreaterThan(0);
  let left = await settledScrollLeft(window);
  for (let flick = 0; flick < 6; flick++) await window.mouse.wheel(0, 8);
  await expect.poll(() => stripScrollLeft(window)).toBeGreaterThan(left);
  left = await settledScrollLeft(window);
  await window.mouse.wheel(0, -60);
  await expect.poll(() => stripScrollLeft(window)).toBeLessThan(left);
  left = await settledScrollLeft(window);
  await window.mouse.wheel(60, 0);
  await expect.poll(() => stripScrollLeft(window)).toBeGreaterThan(left);
  left = await settledScrollLeft(window);
  await window.mouse.wheel(-30, 0);
  await expect.poll(() => stripScrollLeft(window)).toBeLessThan(left);

  await wheelToEnd(window);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");
  const end = await settledScrollLeft(window);
  await window.mouse.wheel(0, 200);
  await window.waitForTimeout(400);
  expect(await stripScrollLeft(window)).toBe(end);

  await expect(selectedTitle(window)).toHaveText("03.md");
  expect(await textScrollTop(window)).toBe(textTop);
  expect(await preview.evaluate(() => globalThis.scrollY)).toBe(previewTop);
  await forceQuit(app);
});

test("TABS-02.1 over tabs that fit, the wheel moves nothing", async () => {
  const { app, window } = await launch({ files: numberedFiles(3, longText) });
  await expect(tabs(window)).toHaveCount(3);
  await expect.poll(() => stripScrolls(window)).toBe(false);
  const preview = await previewFrame(window);
  await window.waitForTimeout(500);
  const textTop = await textScrollTop(window);
  const previewTop = await preview.evaluate(() => globalThis.scrollY);

  await hoverTab(window, "02.md");
  await window.mouse.wheel(0, 200);
  await window.mouse.wheel(200, 0);
  await window.waitForTimeout(400);
  expect(await stripScrollLeft(window)).toBe(0);
  await expect(selectedTitle(window)).toHaveText("03.md");
  expect(await textScrollTop(window)).toBe(textTop);
  expect(await preview.evaluate(() => globalThis.scrollY)).toBe(previewTop);
  await forceQuit(app);
});

test("TABS-02.2 a strip rolled by hand stays where the reader left it until the active tab changes", async () => {
  test.slow();
  const { app, window } = await openTwenty(longText);
  await startAtThird(app, window);
  await hoverTab(window, "01.md");
  await wheelToEnd(window);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");
  await expect.poll(() => placeOf(window, "03.md")).toBe("out");
  const left = await settledScrollLeft(window);
  await window.waitForTimeout(500);
  expect(await stripScrollLeft(window)).toBe(left);

  const text = window.locator(".document:not([hidden]) .cm-content");
  await text.click();
  await window.keyboard.type("typed");
  await expect(text).toContainText("typed");
  await window.waitForTimeout(1500);
  expect(await stripScrollLeft(window)).toBe(left);
  expect(await placeOf(window, "03.md")).toBe("out");
  await expect(selectedTitle(window)).toHaveText("03.md");

  await stepTo(app, window, "04.md");
  await expect.poll(() => placeOf(window, "04.md")).toBe("whole");
  await forceQuit(app);
});

test("TABS-02.3 the strip scrolls only as far as the active tab needs, against the edge it came in by", async () => {
  test.slow();
  const { app, window } = await openTwenty();
  await startAtThird(app, window);
  await expect.poll(() => stripScrollLeft(window)).toBe(0);

  await expect.poll(() => placeOf(window, "02.md")).toBe("whole");
  const before = await settledScrollLeft(window);
  await clickShownPart(window, "02.md");
  await expect(selectedTitle(window)).toHaveText("02.md");
  expect(await settledScrollLeft(window)).toBe(before);

  let number = 2;
  while (number < 20 && (await placeOf(window, nameOf(number + 1))) === "whole") {
    number++;
    await stepTo(app, window, nameOf(number));
    await settledSnapshot(window);
  }
  expect(number).toBeLessThan(20);
  const fromTheRight = nameOf(number + 1);
  await stepTo(app, window, fromTheRight);
  await expect.poll(() => placeOf(window, fromTheRight)).toBe("whole");
  expect((await gapsToEdges(window, fromTheRight))?.right).toBeLessThanOrEqual(8);

  await rollStrip(window, 1);
  number++;
  while (number > 1 && (await placeOf(window, nameOf(number - 1))) === "whole") {
    number--;
    await stepTo(app, window, nameOf(number), true);
    await settledSnapshot(window);
  }
  expect(number).toBeGreaterThan(1);
  const fromTheLeft = nameOf(number - 1);
  await stepTo(app, window, fromTheLeft, true);
  await expect.poll(() => placeOf(window, fromTheLeft)).toBe("whole");
  expect((await gapsToEdges(window, fromTheLeft))?.left).toBeLessThanOrEqual(8);
  await forceQuit(app);
});

test("TABS-01.2 TABS-02.3 the arrow keys walk the tabs and the strip follows, against the edge the tab came in by", async () => {
  test.slow();
  const { app, window } = await openTwenty();
  await stepTo(app, window, "01.md");
  await expect.poll(() => stripScrollLeft(window)).toBe(0);
  await settledSnapshot(window);
  await window.locator(".tab.is-selected").focus();

  let number = 1;
  while (number < 20 && (await placeOf(window, nameOf(number + 1))) === "whole") {
    number++;
    await window.keyboard.press("ArrowRight");
    await expect(selectedTitle(window)).toHaveText(nameOf(number));
    await settledSnapshot(window);
  }
  expect(number).toBeLessThan(20);
  const fromTheRight = nameOf(number + 1);
  await window.keyboard.press("ArrowRight");
  await expect(selectedTitle(window)).toHaveText(fromTheRight);
  await settledSnapshot(window);
  await expect.poll(() => placeOf(window, fromTheRight)).toBe("whole");
  expect((await gapsToEdges(window, fromTheRight))?.right).toBeLessThanOrEqual(8);

  await window.keyboard.press("End");
  await expect(selectedTitle(window)).toHaveText("20.md");
  await settledSnapshot(window);
  await expect.poll(() => placeOf(window, "20.md")).toBe("whole");

  await window.keyboard.press("Home");
  await expect(selectedTitle(window)).toHaveText("01.md");
  await settledSnapshot(window);
  await expect.poll(() => placeOf(window, "01.md")).toBe("whole");
  expect((await gapsToEdges(window, "01.md"))?.left).toBeLessThanOrEqual(8);
  await forceQuit(app);
});

test("TABS-02.4 at its start or rolled to the middle, the strip keeps every part of every tab clear of the title bar's controls", async () => {
  const { app, window } = await openTwenty();
  await resizeWindow(app, window, 700);
  await rollStrip(window, 0);
  await expectStripClearOfControls(window);

  await rollStrip(window, 0.5);
  await cutAtRightEdge(window, await firstPastRightEdge(window));
  await expectStripClearOfControls(window);

  const controlsUnderATab = await window.evaluate(
    () =>
      [...document.querySelectorAll(".toolbar-right button, .toolbar-right [role='radio'], .menu-button")]
        .map((control) => control.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.height > 0)
        .filter((box) => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest(".tab"))
        .length,
  );
  expect(controlsUnderATab).toBe(0);

  const active = await selectedTitle(window).textContent();
  const editorOnly = window.getByRole("radio", { name: "Editor Only" });
  const box = await editorOnly.boundingBox();
  if (!box) throw new Error("no Editor Only control");
  await window.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(editorOnly).toBeChecked();
  await expect(selectedTitle(window)).toHaveText(active ?? "");
  await forceQuit(app);
});

test("TABS-02.4 fourteen tabs end before the window's buttons, the active one whole in view", async () => {
  const { app, window } = await launch({ files: numberedFiles(14) });
  await expect(tabs(window)).toHaveCount(14);
  await expect(selectedTitle(window)).toHaveText("14.md");
  await expect.poll(() => placeOf(window, "14.md")).toBe("whole");
  const layout = await titleBarLayout(window);
  expect(layout.strip.right).toBeLessThanOrEqual(layout.controls.left + 0.5);
  if (process.platform !== "darwin") expect(layout.strip.right).toBeLessThanOrEqual(layout.area.right + 0.5);
  await forceQuit(app);
});
