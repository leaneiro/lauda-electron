import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clickMenu, launch, previewFrame } from "./launch";
import { keepFixture } from "./upgrade-fixture";

// Keeps what a published version leaves in its data folder, as the fixture
// every later version is tested on (upgrade.spec.ts). It runs on the version
// being published, built, from its own folder:
//   LAUDA_UPGRADE_OUT=<this repository>/e2e/upgrade/<version> \
//     npx playwright test -c playwright.upgrade.config.ts
// The app is used out of sight, with documents made up here, until what it
// keeps is off its defaults; <version>/state.md says what that is.

const documents = {
  "draft.md": "# Draft\n\nOnly in Open Recent.\n",
  "chapter-1.md": "# Chapter 1\n\nIt was a bright cold day.\n\n## A section\n\nMore text.\n",
  "notes/README.md": "# Notes\n\nLine one\nLine two\n",
  "work/README.md": "# Work\n\nThe other README.\n",
};

/// The Settings window's choices, sent as it sends them.
const preferences = {
  appearanceMode: "dark",
  editorFontName: "Courier New",
  editorFontSize: 17,
  previewFontName: "system-serif",
  previewFontSize: 19,
  previewLineHeight: 1.8,
  strictLineBreaks: true,
  splitFraction: 0.36,
};

/// Smaller than the default and than a 1024×768 screen, so it comes back as it is.
const windowSize = { width: 900, height: 620 };

test("keeps what this version leaves in its data folder", async () => {
  const out = process.env.LAUDA_UPGRADE_OUT;
  if (!out) throw new Error("Say where the fixture goes: LAUDA_UPGRADE_OUT=<repository>/e2e/upgrade/<version>");
  const { app, window, folder } = await launch({ files: documents });
  await expect(window.locator(".tab")).toHaveCount(4);
  // The draft stays in Open Recent only.
  await window.locator(".tab").first().click();
  await clickMenu(app, "File", "Close");
  await expect(window.locator(".tab .tab-title")).toHaveText(["chapter-1.md", "README.md", "README.md"]);
  await window.locator(".tab").nth(1).click();
  await window.evaluate(
    (changes) =>
      (globalThis as unknown as { lauda: { invoke: (...args: unknown[]) => Promise<void> } }).lauda.invoke(
        "settings:set",
        changes,
      ),
    preferences,
  );
  await clickMenu(app, "View", "Preview Only");
  await previewFrame(window);
  // Medium, then Wide.
  await window.locator(".width-button").click();
  await window.locator(".width-button").click();
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setSize(size.width, size.height),
    windowSize,
  );
  const userData = await app.evaluate(({ app }) => app.getPath("userData"));
  const stored = join(userData, "window-state.json");
  const storedWidth = () => (existsSync(stored) ? JSON.parse(readFileSync(stored, "utf8")).width : null);
  await expect.poll(storedWidth).toBe(windowSize.width);
  await app.close();
  keepFixture(userData, folder, out);
  console.log(`Kept in ${out}. The data folder held: ${readdirSync(userData).join(", ")}`);
});
