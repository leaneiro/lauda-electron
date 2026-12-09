import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { clickMenu, launch, previewFrame } from "./launch";

/// The encodings rule (features/F03, ENCODING-01) through the app's window,
/// with the same note in each encoding from the corpus.

const corpus = join(__dirname, "..", "test", "corpus", "encodings");
const corpusFile = (name: string) => readFileSync(join(corpus, name));

const note =
  "# Notas da reunião\n\nPróximos passos: revisão às 14h, café depois.\n\n- Conferir o orçamento\n- Mandar a ata\n";
const windows1252Line = "“Próximos passos” – revisão às 14h… café depois, € 20.";
const byteOrderMark = String.fromCharCode(0xfeff);
const replacementCharacter = String.fromCharCode(0xfffd);

const shown = (window: Page) => window.locator(".document:not([hidden])");
const encodingNotice = (window: Page) => shown(window).locator(".encoding-notice");
const trashNotice = (window: Page) => shown(window).locator(".trash-notice");
const line = (window: Page, index: number) => shown(window).locator(".cm-line").nth(index);
/// A tab by its document's name, which a narrow tab shortens on screen.
const tab = (window: Page, name: string) => window.locator(`.tab[aria-label="${name}"]`);
const selectedTab = (window: Page) => window.locator(".tab.is-selected");

async function showTab(window: Page, name: string): Promise<void> {
  await tab(window, name).click();
  await expect(selectedTab(window)).toHaveAttribute("aria-label", name);
}

/// Types at the end of the first line, as the reader would.
async function typeInTitle(window: Page, text: string): Promise<void> {
  await line(window, 0).click();
  await window.keyboard.press("End");
  await window.keyboard.type(text);
}

/// Every message box answers with `response`, and what it asked is kept.
async function recordQuestions(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    const kept = globalThis as { asked?: string[] };
    kept.asked = [];
    dialog.showMessageBox = (async (_window: unknown, options: Electron.MessageBoxOptions) => {
      kept.asked?.push(options.message);
      return { response: 0, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  });
}

const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as { asked?: string[] }).asked ?? []);

async function saveAs(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog;
  }, path);
  await clickMenu(app, "File", "Save");
}

async function expectReadOnly(window: Page): Promise<void> {
  await expect(encodingNotice(window)).toBeVisible();
  await expect(encodingNotice(window)).toContainText("This file opens read-only");
  await expect(encodingNotice(window)).toContainText(
    "Lauda isn't sure of the text encoding. Duplicate the file to edit a copy.",
  );
  await expect(shown(window).locator(".cm-content")).toHaveAttribute("contenteditable", "false");
}

const editedNote = note.replace("reunião", "reunião x");
const marked = (mark: number[], body: Buffer) => Buffer.concat([Buffer.from(mark), body]);

for (const [name, written] of [
  ["utf-16le-bom.md", marked([0xff, 0xfe], Buffer.from(editedNote, "utf16le"))],
  ["utf-16be-bom.md", marked([0xfe, 0xff], Buffer.from(editedNote, "utf16le").swap16())],
  ["utf-8-bom.md", marked([0xef, 0xbb, 0xbf], Buffer.from(editedNote))],
] as const) {
  test(`ENCODING-01.1 ENCODING-01.2 ${name} opens editable and is saved in the encoding it came in`, async () => {
    const { app, window, folder } = await launch({ files: { [name]: corpusFile(name) } });
    const preview = await previewFrame(window);
    await expect(line(window, 0)).toHaveText("# Notas da reunião");
    await expect(preview.locator("h1")).toHaveText("Notas da reunião");
    await expect(preview.locator("p")).toHaveText("Próximos passos: revisão às 14h, café depois.");
    expect(await line(window, 0).textContent()).not.toContain(byteOrderMark);
    await expect(encodingNotice(window)).toBeHidden();

    await typeInTitle(window, " x");
    await expect(line(window, 0)).toHaveText("# Notas da reunião x");
    await clickMenu(app, "File", "Save");
    await expect.poll(() => readFileSync(join(folder, name)).equals(written), { timeout: 10_000 }).toBe(true);
    await app.close();
  });
}

test("ENCODING-01.1 ENCODING-01.2 an empty file opens editable and is saved in UTF-8 with no mark", async () => {
  const { app, window, folder } = await launch({ files: { "vazio.md": "" } });
  await previewFrame(window);
  await expect(encodingNotice(window)).toBeHidden();
  await typeInTitle(window, "oi");
  await clickMenu(app, "File", "Save");
  await expect.poll(() => [...readFileSync(join(folder, "vazio.md"))]).toEqual([0x6f, 0x69]);
  await app.close();
});

test("ENCODING-01.3 ENCODING-01.8 windows-1252.md opens read-only, read as Windows-1252", async () => {
  const { app, window } = await launch({ files: { "windows-1252.md": corpusFile("windows-1252.md") } });
  const preview = await previewFrame(window);
  await expectReadOnly(window);
  await expect(line(window, 0)).toHaveText("# Notas da reunião");
  await expect(line(window, 2)).toHaveText(windows1252Line);
  await expect(line(window, 4)).toHaveText("- Conferir o orçamento — já");
  await expect(line(window, 5)).toHaveText("- Mandar a ‘ata’");
  await expect(preview.locator("p")).toHaveText(windows1252Line);
  await expect(preview.locator("li")).toHaveText(["Conferir o orçamento — já", "Mandar a ‘ata’"]);
  await app.close();
});

test("ENCODING-01.3 ENCODING-01.8 latin-1.md opens read-only, read as Windows-1252", async () => {
  const { app, window } = await launch({ files: { "latin-1.md": corpusFile("latin-1.md") } });
  const preview = await previewFrame(window);
  await expectReadOnly(window);
  await expect(line(window, 2)).toHaveText("Próximos passos: revisão às 14h, café depois.");
  await expect(preview.locator("h1")).toHaveText("Notas da reunião");
  await app.close();
});

test("ENCODING-01.3 ENCODING-01.9 utf-8-bad-byte.md opens read-only, read as UTF-8", async () => {
  const { app, window } = await launch({ files: { "utf-8-bad-byte.md": corpusFile("utf-8-bad-byte.md") } });
  const preview = await previewFrame(window);
  await expectReadOnly(window);
  await expect(line(window, 0)).toHaveText("# Notas da reunião");
  await expect(line(window, 2)).toHaveText(`Próximos passos: revisão às 14h, café${replacementCharacter} depois.`);
  await expect(preview.locator("h1")).toHaveText("Notas da reunião");
  await expect(preview.locator("p")).toHaveText(`Próximos passos: revisão às 14h, café${replacementCharacter} depois.`);
  await app.close();
});

test("ENCODING-01.3 a file with zero bytes and no mark, and one in UTF-32, open read-only", async () => {
  const utf32 = Buffer.alloc(4 * 4);
  for (const [index, code] of [0xfeff, 0x23, 0x20, 0x41].entries()) utf32.writeUInt32LE(code, index * 4);
  const { app, window } = await launch({
    files: { "sem-bom.md": Buffer.from("# Notas\n", "utf16le"), "utf-32.md": utf32 },
  });
  await previewFrame(window);
  await showTab(window, "sem-bom.md");
  await expectReadOnly(window);
  await showTab(window, "utf-32.md");
  await expectReadOnly(window);
  // FF FE 00 00 is UTF-32's mark, not UTF-16's followed by a NUL.
  await expect(line(window, 0)).toHaveText("# A");
  await app.close();
});

/// The notice is a translucent veil over the text: how much of the editor it
/// covers and how opaque it is, as the reader sees them.
function veilOver(window: Page): Promise<{ covers: boolean; alpha: number }> {
  return window.evaluate(() => {
    const veil = document.querySelector(".document:not([hidden]) .encoding-notice");
    const text = document.querySelector(".document:not([hidden]) .cm-content");
    if (!veil || !text) return { covers: false, alpha: 0 };
    const a = veil.getBoundingClientRect();
    const b = text.getBoundingClientRect();
    const background = getComputedStyle(veil).backgroundColor;
    const alpha = Number(/\/\s*([\d.]+)\)|,\s*([\d.]+)\)$/.exec(background)?.slice(1).find(Boolean) ?? 1);
    const covers =
      a.left <= b.left && a.top <= b.top && a.right >= b.right && a.bottom >= Math.min(b.bottom, b.top + 20);
    return { covers, alpha };
  });
}

/// The pointer's cursor over the start of the text, whatever is on top of it.
async function cursorOverText(window: Page): Promise<string> {
  const box = await shown(window).locator(".cm-content").boundingBox();
  return window.evaluate(
    ([x, y]) => {
      const element = document.elementFromPoint(x as number, y as number);
      return element ? getComputedStyle(element).cursor : "none";
    },
    [(box?.x ?? 0) + 5, (box?.y ?? 0) + 5],
  );
}

test("ENCODING-01.3 ENCODING-01.4 ENCODING-01.5 ENCODING-01.7 in a tab beside outro.md, only its tab has the notice", async () => {
  const { app, window, folder } = await launch({
    files: { "windows-1252.md": corpusFile("windows-1252.md"), "outro.md": "outro" },
  });
  await previewFrame(window);
  await showTab(window, "windows-1252.md");
  await expectReadOnly(window);
  const veil = await veilOver(window);
  expect(veil.covers).toBe(true);
  expect(veil.alpha).toBeGreaterThan(0);
  expect(veil.alpha).toBeLessThan(1);
  expect(await cursorOverText(window)).toBe("default");

  // Nothing dismisses it: a click on the veil and on the card, Esc.
  await encodingNotice(window).click({ position: { x: 5, y: 5 } });
  await encodingNotice(window).locator(".notice-title").click();
  await window.keyboard.press("Escape");
  await expect(encodingNotice(window)).toBeVisible();

  await showTab(window, "outro.md");
  await expect(encodingNotice(window)).toBeHidden();
  // The text's own cursor, the I-beam.
  expect(["auto", "text"]).toContain(await cursorOverText(window));
  await typeInTitle(window, "x");
  await expect(line(window, 0)).toHaveText("outrox");
  await expect.poll(() => readFileSync(join(folder, "outro.md"), "utf8"), { timeout: 6000 }).toBe("outrox");

  await showTab(window, "windows-1252.md");
  await expect(encodingNotice(window)).toBeVisible();
  await app.close();
});

test("ENCODING-01.6 ENCODING-01.7 takes no edit and writes nothing, and closes and quits asking nothing", async () => {
  const original = corpusFile("windows-1252.md");
  const { app, window, folder } = await launch({
    files: { "windows-1252.md": original, "outro.md": "outro" },
  });
  const file = join(folder, "windows-1252.md");
  await previewFrame(window);
  await showTab(window, "windows-1252.md");
  await expectReadOnly(window);
  await recordQuestions(app);

  // Without the keyboard, no typing, paste, cut or undo reaches the text.
  const focused = await window.evaluate(() => {
    const text = document.querySelector<HTMLElement>(".document:not([hidden]) .cm-content");
    text?.focus();
    return text?.contains(document.activeElement) ?? false;
  });
  expect(focused).toBe(false);
  await window.keyboard.type("x");
  await app.evaluate(({ BrowserWindow, clipboard }) => {
    clipboard.writeText("pasted");
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    contents?.paste();
    contents?.cut();
    contents?.undo();
  });
  await clickMenu(app, "File", "Save");
  await clickMenu(app, "Format", "Bold");
  await expect(line(window, 2)).toHaveText(windows1252Line);
  // A write, were there one, would come with the autosave's pause.
  await window.waitForTimeout(2500);
  expect(readFileSync(file).equals(original)).toBe(true);

  await clickMenu(app, "File", "Close");
  await expect(window.locator(".document")).toHaveCount(1);
  await expect(line(window, 0)).toHaveText("outro");
  expect(await asked(app)).toEqual([]);
  expect(readFileSync(file).equals(original)).toBe(true);
  await app.close();
});

test("ENCODING-01.6 quitting with the file open asks nothing and writes nothing", async () => {
  const original = corpusFile("utf-8-bad-byte.md");
  const { app, window, folder } = await launch({ files: { "utf-8-bad-byte.md": original } });
  await previewFrame(window);
  await expectReadOnly(window);
  await recordQuestions(app);
  const quit = app.waitForEvent("close");
  await app.evaluate(({ app }) => app.quit());
  await quit;
  expect(readFileSync(join(folder, "utf-8-bad-byte.md")).equals(original)).toBe(true);
});

test("ENCODING-01.6 in the Trash and back, it is still read-only", async () => {
  const original = corpusFile("windows-1252.md");
  const { app, window, folder, trash } = await launch({ files: { "windows-1252.md": original } });
  const home = join(folder, "windows-1252.md");
  const trashed = join(trash, "windows-1252.md");
  await previewFrame(window);
  await expectReadOnly(window);

  // In the Trash, the Trash's notice says where the file is.
  renameSync(home, trashed);
  await expect(trashNotice(window)).toBeVisible();
  await expect(encodingNotice(window)).toBeHidden();

  renameSync(trashed, home);
  await expect(trashNotice(window)).toBeHidden();
  await expectReadOnly(window);
  await window.keyboard.type("x");
  await window.waitForTimeout(2500);
  expect(readFileSync(home).equals(original)).toBe(true);
  await app.close();
});

test("ENCODING-01.10 Duplicate opens an editable copy that is saved in UTF-8 with no mark", async () => {
  const windows1252 = corpusFile("windows-1252.md");
  const badByte = corpusFile("utf-8-bad-byte.md");
  const { app, window, folder } = await launch({
    files: { "windows-1252.md": windows1252, "utf-8-bad-byte.md": badByte },
  });
  await previewFrame(window);

  await showTab(window, "windows-1252.md");
  await clickMenu(app, "File", "Duplicate");
  await expect(selectedTab(window)).toHaveAttribute("aria-label", "windows-1252 copy");
  await expect(encodingNotice(window)).toBeHidden();
  await expect(line(window, 2)).toHaveText(windows1252Line);
  await typeInTitle(window, "x");
  await expect(line(window, 0)).toHaveText("# Notas da reuniãox");
  const copy = join(folder, "copia.md");
  await saveAs(app, copy);
  await expect(selectedTab(window)).toHaveAttribute("aria-label", "copia.md");
  const shownText = `# Notas da reuniãox\n\n${windows1252Line}\n\n- Conferir o orçamento — já\n- Mandar a ‘ata’\n`;
  await expect.poll(() => readFileSync(copy).equals(Buffer.from(shownText))).toBe(true);

  await showTab(window, "utf-8-bad-byte.md");
  await clickMenu(app, "File", "Duplicate");
  await expect(encodingNotice(window)).toBeHidden();
  const other = join(folder, "outra-copia.md");
  await saveAs(app, other);
  // The replacement character is written as U+FFFD.
  await expect
    .poll(
      () =>
        existsSync(other) &&
        readFileSync(other).includes(Buffer.from([0x63, 0x61, 0x66, 0xc3, 0xa9, 0xef, 0xbf, 0xbd, 0x20])),
    )
    .toBe(true);

  // The originals keep their bytes, and stay read-only.
  expect(readFileSync(join(folder, "windows-1252.md")).equals(windows1252)).toBe(true);
  expect(readFileSync(join(folder, "utf-8-bad-byte.md")).equals(badByte)).toBe(true);
  await showTab(window, "windows-1252.md");
  await expectReadOnly(window);
  await app.close();
});

/// Converted to UTF-8 in another editor, the file holds the same text in an
/// encoding the app is sure of: the notice goes, and it takes edits.
test("ENCODING-01.1 a read-only file another program writes again in UTF-8 takes edits", async () => {
  const { app, window, folder } = await launch({ files: { "windows-1252.md": corpusFile("windows-1252.md") } });
  const file = join(folder, "windows-1252.md");
  await previewFrame(window);
  await expectReadOnly(window);

  const asUTF8 = `# Notas da reunião\n\n${windows1252Line}\n\n- Conferir o orçamento — já\n- Mandar a ‘ata’\n`;
  writeFileSync(file, asUTF8);
  await expect(encodingNotice(window)).toBeHidden();
  await typeInTitle(window, " x");
  await expect.poll(() => readFileSync(file, "utf8"), { timeout: 6000 }).toBe(asUTF8.replace("reunião", "reunião x"));
  await app.close();
});

/// Written over in Windows-1252 by another program, an editable file with
/// nothing unsaved shows the new text, read-only.
test("ENCODING-01.3 an editable file another program writes again in Windows-1252 turns read-only", async () => {
  const { app, window, folder } = await launch({ files: { "outro.md": "outro" } });
  await previewFrame(window);
  await expect(encodingNotice(window)).toBeHidden();
  writeFileSync(join(folder, "outro.md"), corpusFile("windows-1252.md"));
  await expectReadOnly(window);
  await expect(line(window, 2)).toHaveText(windows1252Line);
  await app.close();
});

test("ENCODING-01.7 Rename and Move To take the read-only file along with its bytes", async () => {
  const original = corpusFile("windows-1252.md");
  const { app, window, folder } = await launch({ files: { "windows-1252.md": original } });
  await previewFrame(window);
  await expectReadOnly(window);
  const renamed = join(folder, "ata.md");
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog;
  }, renamed);
  await clickMenu(app, "File", "Rename…");
  await expect.poll(() => existsSync(renamed)).toBe(true);
  expect(readFileSync(renamed).equals(original)).toBe(true);
  expect(existsSync(join(folder, "windows-1252.md"))).toBe(false);
  await expectReadOnly(window);

  const elsewhere = join(folder, "moved");
  mkdirSync(elsewhere);
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
  }, elsewhere);
  await clickMenu(app, "File", "Move To…");
  await expect.poll(() => existsSync(join(elsewhere, "ata.md"))).toBe(true);
  expect(readFileSync(join(elsewhere, "ata.md")).equals(original)).toBe(true);
  expect(existsSync(renamed)).toBe(false);
  await expectReadOnly(window);
  await app.close();
});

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
