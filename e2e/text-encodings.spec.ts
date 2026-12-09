import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { launch, previewFrame } from "./launch";

/// The encodings rule (features/F03, ENCODING-01) through the app's window.

const byteOrderMark = String.fromCharCode(0xfeff);

/// Notepad before Windows 10 1903, and PowerShell 5's Set-Content -Encoding
/// UTF8, start the file with a byte order mark.
test("ENCODING-01.11 a settings file with a byte order mark keeps the reader's settings", async () => {
  const stored = { appearanceMode: "dark", editorFontSize: 18, hasShownWelcomeGuide: true };
  const { app, window, folder } = await launch({
    files: { "a.md": "# A\n" },
    settingsText: byteOrderMark + JSON.stringify(stored),
  });
  await previewFrame(window);

  const softly = expect.configure({ soft: true });
  softly(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");
  await softly
    .poll(() =>
      window
        .locator(".editor-pane")
        .first()
        .evaluate((pane) => getComputedStyle(pane).getPropertyValue("--editor-size").trim()),
    )
    .toBe("18px");

  // One change in Settings writes the file again, with every setting.
  await window.evaluate(() =>
    (globalThis as unknown as { lauda: { invoke: (...args: unknown[]) => Promise<void> } }).lauda.invoke(
      "settings:set",
      { previewFontSize: 20 },
    ),
  );
  await app.close();
  const written = readFileSync(join(folder, "..", "user-data", "settings.json"), "utf8").replace(byteOrderMark, "");
  expect(JSON.parse(written)).toMatchObject({ ...stored, previewFontSize: 20 });
});
