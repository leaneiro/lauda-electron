import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { expect, test } from "@playwright/test";
import { launch, previewFrame } from "./launch";
import { placeFixture } from "./upgrade-fixture";

// The reader opens a new version with all that the one before left in its
// data folder. Each fixture in upgrade/ is what a published version left
// (upgrade.capture.ts made it), and this version must open it in the same
// state: upgrade/<version>/state.md lists what the reader sees. A failure
// here is the new version misreading what an older one wrote: it reads the
// old format, or moves it over with the same result, and the test isn't
// changed to pass.

const fixtures = join(__dirname, "upgrade");
const versions = existsSync(fixtures) ? readdirSync(fixtures).filter((name) => /^\d+\.\d+\.\d+$/.test(name)) : [];

/// What Open Recent lists, without its separators.
function openRecentTitles(app: Awaited<ReturnType<typeof launch>>["app"]) {
  return app.evaluate(({ Menu }) => {
    const file = Menu.getApplicationMenu()?.items.find((item) => item.label === "File");
    const recent = file?.submenu?.items.find((item) => item.label === "Open Recent");
    return recent?.submenu?.items.filter((item) => item.type !== "separator").map((item) => item.label) ?? [];
  });
}

for (const version of versions) {
  test(`what ${version} left in the data folder opens as it was left`, async () => {
    const root = mkdtempSync(join(tmpdir(), "lauda-upgrade-"));
    const { userData } = placeFixture(join(fixtures, version), root);
    const { app, window } = await launch({ userData });

    // The tabs, in their order, and the one in front.
    await expect(window.locator(".tab .tab-title")).toHaveText(["chapter-1.md", "README.md", "README.md"]);
    await expect(window.locator(".tab").nth(1)).toHaveClass(/is-selected/);
    const preview = await previewFrame(window);
    await expect(preview.locator("h1")).toHaveText("Notes");

    // The preferences.
    await expect.poll(() => window.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    const editor = window.locator(".document:not([hidden]) .editor-pane");
    const editorStyle = (name: string) =>
      editor.evaluate((pane, property) => getComputedStyle(pane).getPropertyValue(property).trim(), name);
    await expect.poll(() => editorStyle("--editor-size")).toBe("17px");
    expect(await editorStyle("--editor-font")).toMatch(/^"Courier New"/);
    const previewStyle = (name: string) =>
      preview.evaluate(
        (property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(),
        name,
      );
    await expect.poll(() => previewStyle("--psize")).toBe("19px");
    expect(await previewStyle("--plh")).toBe("1.8");
    expect(await previewStyle("--pfont")).toContain("ui-serif");
    // Strict line breaks: the two lines are one paragraph, with no break.
    await expect(preview.locator("p")).toHaveText("Line one Line two");
    await expect(preview.locator("p br")).toHaveCount(0);

    // What the app remembers: preview only at the widest text, and the
    // divider where the reader left it.
    const panes = window.locator(".document:not([hidden]) .panes");
    await expect(panes).toHaveAttribute("data-mode", "previewOnly");
    const textWidth = () => preview.locator("article").evaluate((article) => getComputedStyle(article).maxWidth);
    await expect.poll(textWidth).toBe(`${90 * 16}px`);
    expect(await panes.evaluate((element) => element.style.getPropertyValue("--split"))).toBe("0.36");

    // The window's size. Where it was is left out: kept out of sight, the
    // window that made the fixture was off the screens, and it opens where
    // it can be reached instead.
    const bounds = await app.evaluate(({ BrowserWindow }) => {
      const shown = BrowserWindow.getAllWindows()[0];
      return shown && { ...shown.getNormalBounds(), maximized: shown.isMaximized() };
    });
    expect(bounds).toMatchObject({ width: 900, height: 620, maximized: false });

    // Open Recent: the four files, the last opened first, and the two
    // README.md told apart by their folder.
    await expect
      .poll(() => openRecentTitles(app))
      .toEqual([`…${sep}work${sep}README.md`, `…${sep}notes${sep}README.md`, "chapter-1.md", "draft.md", "Clear Menu"]);
    await app.close();
  });
}
