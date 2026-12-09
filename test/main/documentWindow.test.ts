import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// The window is a stand-in that keeps what is sent to its page; the data
// folder, where the window's place would be read from, is a temporary one.
const userData = mkdtempSync(join(tmpdir(), "lauda-window-"));
afterAll(() => rmSync(userData, { recursive: true, force: true }));
const sent: string[] = [];
vi.mock("electron", () => {
  class BrowserWindow {
    readonly webContents = { send: (channel: string) => sent.push(channel), on: () => {} };
    loadURL() {}
    on() {}
    setMenuBarVisibility() {}
    setOpacity() {}
    setIgnoreMouseEvents() {}
    setPosition() {}
    showInactive() {}
    show() {}
    maximize() {}
  }
  const workArea = { x: 0, y: 0, width: 1440, height: 900 };
  return {
    app: { isPackaged: false, getAppPath: () => userData, getPath: () => userData },
    BrowserWindow,
    nativeTheme: { shouldUseDarkColors: false },
    protocol: {},
    screen: { getPrimaryDisplay: () => ({ workArea }), getAllDisplays: () => [{ workArea }] },
  };
});

const { DocumentWindow } = await import("../../src/main/windows");

describe("what the main process sends the document window's page", () => {
  it("holds what it sends until the page says it listens, then sends it at once", async () => {
    const documentWindow = new DocumentWindow(() => {});
    documentWindow.whenReady(() =>
      documentWindow.send("workspace:open", { filePath: "/a.md", text: "# A", encoding: "utf-8" }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(sent).toEqual([]);

    documentWindow.pageListens(documentWindow.ensure().webContents);
    expect(sent).toEqual(["workspace:open"]);
    documentWindow.whenReady(() => documentWindow.send("workspace:select", { filePath: "/a.md" }));
    expect(sent).toEqual(["workspace:open", "workspace:select"]);
  });

  it("takes no word from another window's page", () => {
    sent.splice(0);
    const documentWindow = new DocumentWindow(() => {});
    documentWindow.whenReady(() =>
      documentWindow.send("workspace:open", { filePath: "/a.md", text: "# A", encoding: "utf-8" }),
    );
    documentWindow.pageListens({} as Electron.WebContents);
    expect(sent).toEqual([]);
  });
});
