import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app } from "electron";
import type { SessionContents } from "../shared/ipc";
import { defaultPreferences, type Settings, sanitizeSettings } from "../shared/settings";
import { logFailure } from "./log";

/// A small JSON file in the app's data folder. Written atomically (a temporary
/// file, then a rename), so a crash mid-write never leaves half a file.
class JSONFile<T> {
  constructor(private readonly name: string) {}

  /// Worked out on use: the data folder is only settled once the app has
  /// started (tests and the Mac build choose their own).
  private get path(): string {
    return join(app.getPath("userData"), this.name);
  }

  /// A file edited in another program may start with UTF-8's byte order
  /// mark (Notepad before Windows 10 1903, PowerShell 5's Set-Content), which
  /// JSON.parse refuses and TextDecoder drops (features/F03, ENCODING-01.11).
  read(): unknown {
    try {
      return JSON.parse(new TextDecoder().decode(readFileSync(this.path)));
    } catch {
      return undefined;
    }
  }

  write(value: T): void {
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const temporary = `${this.path}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(value, null, 2));
      renameSync(temporary, this.path);
    } catch (error) {
      logFailure("settings", `Writing ${this.name}`, error);
    }
  }
}

/// Every setting, with the native app's defaults. A change reaches the
/// windows at once; the file is written once the changes pause, since a
/// slider sends one with each step, and when the app quits.
export class SettingsStore {
  private readonly file = new JSONFile<Settings>("settings.json");
  private current: Settings;
  private readonly listeners = new Set<(settings: Settings) => void>();
  private writeTimer: NodeJS.Timeout | undefined;

  constructor(private readonly writePause = 300) {
    this.current = sanitizeSettings(this.file.read());
  }

  get value(): Settings {
    return this.current;
  }

  update(changes: Partial<Settings>): void {
    this.current = sanitizeSettings({ ...this.current, ...changes });
    clearTimeout(this.writeTimer);
    this.writeTimer = setTimeout(() => this.flush(), this.writePause);
    for (const listener of this.listeners) listener(this.current);
  }

  /// Writes a change still waiting for its pause, as the app quits.
  flush(): void {
    if (this.writeTimer === undefined) return;
    clearTimeout(this.writeTimer);
    this.writeTimer = undefined;
    this.file.write(this.current);
  }

  /// Restore Defaults: every preference goes back to its default; what the
  /// app remembers (the view mode, the welcome guide) stays.
  restoreDefaults(): void {
    this.update(defaultPreferences);
  }

  onChange(listener: (settings: Settings) => void): void {
    this.listeners.add(listener);
  }
}

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

/// Where the window was, as the native window's frame autosave keeps it.
export const windowStateFile = new JSONFile<WindowState>("window-state.json");

export function readWindowState(): WindowState | undefined {
  const stored = windowStateFile.read() as Partial<WindowState> | undefined;
  if (!stored || typeof stored.width !== "number" || typeof stored.height !== "number") return undefined;
  return {
    x: typeof stored.x === "number" ? stored.x : undefined,
    y: typeof stored.y === "number" ? stored.y : undefined,
    width: stored.width,
    height: stored.height,
    maximized: stored.maximized === true,
  };
}

/// The tabs the reader left open, which come back at the next launch.
export const sessionFile = new JSONFile<SessionContents>("session.json");

export function readSession(): SessionContents {
  const stored = sessionFile.read() as Partial<SessionContents> | undefined;
  const files = Array.isArray(stored?.files) ? stored.files.filter((f): f is string => typeof f === "string") : [];
  const selected = typeof stored?.selected === "string" ? stored.selected : null;
  return { files, selected };
}

/// Open Recent, most recent first.
export class RecentFiles {
  private static readonly limit = 10;
  private readonly file = new JSONFile<string[]>("recent-files.json");
  private files: string[];
  private readonly listeners = new Set<() => void>();

  constructor() {
    const stored = this.file.read();
    this.files = Array.isArray(stored) ? stored.filter((f): f is string => typeof f === "string") : [];
  }

  get list(): readonly string[] {
    return this.files;
  }

  /// What Open Recent offers: the files that are there now. One on a disk
  /// that is not connected stays in the list and comes back with it.
  get available(): readonly string[] {
    return this.files.filter((filePath) => existsSync(filePath));
  }

  /// A file that failed to open leaves the list when it is gone for good:
  /// its folder is there and the file is not. With the folder gone too (a
  /// disk not connected) it stays.
  forgetIfGone(filePath: string): void {
    if (existsSync(filePath) || !existsSync(dirname(filePath))) return;
    this.forget(filePath);
  }

  note(filePath: string): void {
    this.files = [filePath, ...this.files.filter((f) => f !== filePath)].slice(0, RecentFiles.limit);
    this.file.write(this.files);
    app.addRecentDocument(filePath);
    this.changed();
  }

  forget(filePath: string): void {
    this.files = this.files.filter((f) => f !== filePath);
    this.file.write(this.files);
    this.changed();
  }

  clear(): void {
    this.files = [];
    this.file.write(this.files);
    app.clearRecentDocuments();
    this.changed();
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
