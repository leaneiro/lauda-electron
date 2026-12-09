import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// The settings live in Electron's data folder; here it is a temporary one.
const userData = mkdtempSync(join(tmpdir(), "lauda-encodings-"));
vi.mock("electron", () => ({
  app: { getPath: () => userData, addRecentDocument: () => {}, clearRecentDocuments: () => {} },
}));
afterAll(() => rmSync(userData, { recursive: true, force: true }));

const { RecentFiles, SettingsStore, readSession, readWindowState } = await import("../../src/main/store");

const byteOrderMark = String.fromCharCode(0xfeff);

/// Notepad before Windows 10 1903, and PowerShell 5's Set-Content -Encoding
/// UTF8, start the file with a byte order mark.
function writeWithByteOrderMark(name: string, value: unknown): void {
  writeFileSync(join(userData, name), byteOrderMark + JSON.stringify(value));
}

describe("ENCODING-01.11 the data folder's files saved with a byte order mark", () => {
  it("keep the reader's settings", () => {
    const stored = { appearanceMode: "dark", editorFontSize: 18, hasShownWelcomeGuide: true };
    writeWithByteOrderMark("settings.json", stored);
    expect(new SettingsStore().value).toMatchObject(stored);
  });

  it("keep the tabs, the window and the recent files", () => {
    writeWithByteOrderMark("session.json", { files: ["/notes/a.md", "/notes/b.md"], selected: "/notes/b.md" });
    writeWithByteOrderMark("window-state.json", { x: 40, y: 60, width: 1100, height: 700, maximized: false });
    writeWithByteOrderMark("recent-files.json", ["/notes/b.md", "/notes/a.md"]);
    expect(readSession()).toEqual({ files: ["/notes/a.md", "/notes/b.md"], selected: "/notes/b.md" });
    expect(readWindowState()).toEqual({ x: 40, y: 60, width: 1100, height: 700, maximized: false });
    expect(new RecentFiles().list).toEqual(["/notes/b.md", "/notes/a.md"]);
  });
});
