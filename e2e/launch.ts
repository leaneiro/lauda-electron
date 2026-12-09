import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type ElectronApplication, _electron as electron, type Page } from "@playwright/test";

/// The app's windows stay out of sight and never take the keyboard from
/// the app in use (LAUDA_OFFSCREEN, see windows.ts), so a test run can go
/// on while the reader works. LAUDA_ONSCREEN=1 shows them, to watch a run.
export const outOfSight: Record<string, string> = process.env.LAUDA_ONSCREEN === "1" ? {} : { LAUDA_OFFSCREEN: "1" };

export interface Launched {
  app: ElectronApplication;
  window: Page;
  folder: string;
  /// A folder that stands for the Trash: the real one is never a test's.
  trash: string;
}

/// Starts the built app with a data folder of its own (so nothing the
/// reader has is touched) and, optionally, files to open and where the
/// window was left. A file's name may hold folders ("notes/README.md"), and
/// its contents may be bytes, written as they are (another encoding, a BOM).
export async function launch(
  options: {
    files?: Record<string, string | Uint8Array>;
    settings?: object;
    /// The settings file exactly as another program left it, in place of
    /// `settings`.
    settingsText?: string;
    locale?: string;
    windowState?: object;
    /// A data folder made beforehand, as an older version left it, used as
    /// it is: no settings or window state are written into it.
    userData?: string;
  } = {},
): Promise<Launched> {
  const folder = mkdtempSync(join(tmpdir(), "lauda-e2e-"));
  const userData = options.userData ?? join(folder, "user-data");
  const documents = join(folder, "docs");
  const trash = join(folder, "bin");
  mkdirSync(documents, { recursive: true });
  mkdirSync(trash, { recursive: true });
  if (!options.userData) {
    mkdirSync(userData, { recursive: true });
    writeFileSync(
      join(userData, "settings.json"),
      options.settingsText ?? JSON.stringify({ hasShownWelcomeGuide: true, ...options.settings }),
    );
    if (options.windowState) writeFileSync(join(userData, "window-state.json"), JSON.stringify(options.windowState));
  }
  const paths = Object.entries(options.files ?? {}).map(([name, contents]) => {
    const path = join(documents, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
    return path;
  });
  // LAUDA_EXECUTABLE runs the tests against a packaged app instead.
  const executablePath = process.env.LAUDA_EXECUTABLE;
  const app = await electron.launch({
    // The app's own theme, not an emulated one.
    colorScheme: null,
    executablePath,
    args: executablePath ? paths : [".", ...paths],
    env: {
      ...process.env,
      ...outOfSight,
      LAUDA_USER_DATA: userData,
      LAUDA_LOCALE: options.locale ?? "en",
      LAUDA_TRASH: trash,
    },
  });
  const window = await app.firstWindow();
  // The page is up, not only its HTML: it takes the platform's look and
  // sets its listeners up in one go (app.ts), so what a test does next
  // reaches an app that has started.
  await window.waitForSelector("body[class*='platform-']");
  return { app, window, folder: documents, trash };
}

/// The preview's frame, once its page has loaded.
export async function previewFrame(window: Page, index = 0) {
  await window.waitForFunction(
    (i) => document.querySelectorAll(".document:not([hidden]) .preview-frame").length > i,
    index,
  );
  const handle = await window.locator(".document:not([hidden]) .preview-frame").nth(index).elementHandle();
  const frame = await handle!.contentFrame();
  await frame!.waitForSelector("#content");
  return frame!;
}

/// Clicks a menu item by its labels, as the reader would. Keys pressed
/// through the page never reach the system's menus, so a test can't use a
/// menu's shortcut; this goes through the same items.
export async function clickMenu(app: ElectronApplication, ...path: string[]): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, path) => {
    let items = Menu.getApplicationMenu()?.items ?? [];
    let item: Electron.MenuItem | undefined;
    for (const label of path) {
      item = items.find((candidate) => candidate.label === label);
      if (!item) throw new Error(`No menu item ${label}`);
      items = item.submenu?.items ?? [];
    }
    item?.click(undefined, BrowserWindow.getAllWindows()[0], undefined as never);
  }, path);
}

/// Ends the app at once, whatever it still asks about, and waits until it
/// has gone, as app.close() does: the next test's app never starts beside
/// one still shutting down.
export async function forceQuit(app: ElectronApplication): Promise<void> {
  const child = app.process();
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await exited;
}
