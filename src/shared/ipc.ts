import type { Locale } from "./i18n";
import type { Settings, ViewMode } from "./settings";

/// What the window asks the main process (ipcRenderer.invoke), with the
/// arguments each request takes and what it answers.
export interface Requests {
  "app:init": { args: []; result: InitialState };
  /// The window's page listens for the events below: what the main process
  /// held for it (the files to open, the welcome guide) goes out now.
  "window:listening": { args: []; result: void };
  "settings:fit-window": { args: [height: number]; result: void };
  "app:open-external": { args: [url: string]; result: void };
  "app:read-clipboard": { args: []; result: string };
  /// A failure in the window, for the log: what was being done, and the
  /// error's kind, never its message.
  "app:log-failure": { args: [what: string, kind: string]; result: void };
  "app:open-files": { args: [paths: string[]]; result: void };
  "window:set-document": { args: [info: WindowDocumentInfo]; result: void };
  "window:title-bar-double-click": { args: []; result: void };
  "window:show-menu": { args: [x: number, y: number]; result: void };
  "window:closed-everything": { args: [ok: boolean]; result: void };
  /// The reader closed the last tab: the window goes, as the native one does.
  "window:close": { args: []; result: void };
  "doc:register-folder": { args: [documentId: string, filePath: string | null]; result: string };
  "doc:forget-folder": { args: [documentId: string]; result: void };
  "doc:write": { args: [filePath: string, text: string, encoding: TextEncoding]; result: WriteResult };
  "doc:save-as": { args: [request: SaveAsRequest]; result: string | null };
  "doc:rename": { args: [filePath: string]; result: string | null };
  "doc:move": { args: [filePath: string]; result: string | null };
  "doc:ask-save-changes": { args: [title: string]; result: "save" | "dontSave" | "cancel" };
  /// Another app changed a file the reader has changes of their own to:
  /// which of the two to keep.
  "doc:ask-changed-elsewhere": { args: [title: string]; result: "saveAnyway" | "revert" };
  /// The file manager opens on the Trash, with the document's file chosen.
  "doc:show-in-trash": { args: [filePath: string]; result: void };
  /// Closing a document whose file is in the Trash, with an edit kept that
  /// can't be saved there: whether to close all the same. Taken down as
  /// Cancel when the file is deleted from the Trash meanwhile.
  "doc:ask-close-in-trash": { args: [filePath: string, title: string]; result: boolean };
  /// The file came back from the Trash changed, and the document has an
  /// edit kept: which text to keep.
  "doc:ask-changed-in-trash": { args: [title: string]; result: "keep" | "useFile" };
  /// Watches a document's file, from the text the window holds of it.
  "doc:watch": { args: [filePath: string, text: string, encoding: TextEncoding | null]; result: void };
  "doc:unwatch": { args: [filePath: string]; result: void };
  "doc:show-error": { args: [message: string, detail: string]; result: void };
  "session:store": { args: [session: SessionContents]; result: void };
  "images:import": { args: [documentPath: string, files: string[]]; result: ImageImportResult };
  "images:save-pasted": { args: [documentPath: string, png: Uint8Array]; result: ImageImportResult };
  "images:ask-save-first": { args: []; result: void };
  "export:html": { args: [request: ExportRequest]; result: void };
  "export:pdf": { args: [request: ExportRequest]; result: void };
  "settings:set": { args: [changes: Partial<Settings>]; result: void };
  "settings:restore-defaults": { args: []; result: void };
  "menu:set-state": { args: [state: MenuState]; result: void };
}

/// What the main process tells the window (webContents.send).
export interface Events {
  "menu:command": MenuCommand;
  "workspace:open": OpenDocument;
  /// Brings an open file's tab forward; a file with no tab is left alone.
  "workspace:select": { filePath: string };
  /// The window's close button or Quit: every tab answers, and they stay
  /// in the session for the next launch.
  "workspace:close-everything": Record<string, never>;
  "settings:changed": Settings;
  "doc:changed-on-disk": { filePath: string } & FileText;
  /// The file of an open document went to the Trash. The document keeps
  /// the path it had: that is where the file comes back to.
  "doc:trashed": { filePath: string };
  /// It is back where it was, holding this text.
  "doc:put-back": { filePath: string } & FileText;
  /// It left the Trash without coming back: there is no file any more.
  "doc:gone-from-trash": { filePath: string };
  /// Another program renamed the file in its folder: the document follows.
  "doc:renamed": { from: string; to: string };
  "window:state": { isFullScreen: boolean; isFocused: boolean };
}

export type RequestChannel = keyof Requests;
export type EventChannel = keyof Events;

export type Platform = "darwin" | "win32" | "linux";

export interface InitialState {
  platform: Platform;
  locale: Locale;
  settings: Settings;
  version: string;
  gitHash: string;
  /// Room the system's window buttons take on the right (Windows and
  /// Linux draw them over the title bar), in CSS pixels.
  windowControlsWidth: number;
}

/// How a document's text goes back to its file, as it came (features/F03,
/// ENCODING-01.2): UTF-8 with or without its byte order mark, or UTF-16
/// either way round, with its mark.
export type TextEncoding = "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be";

/// What a file holds, as the app reads it: the text, and the encoding it
/// goes back in. None when the app isn't sure how the file was written: it
/// is read-only then, and never written (ENCODING-01.3, ENCODING-01.6).
export interface FileText {
  text: string;
  encoding: TextEncoding | null;
}

/// A document the window should show as a tab, selecting it if it is
/// already open.
export interface OpenDocument {
  filePath: string | null;
  text: string;
  /// How the text goes back to its file, as in FileText: null opens it
  /// read-only. UTF-8 for a document without a file, which is saved so
  /// (ENCODING-01.10).
  encoding: TextEncoding | null;
  /// For a document without a file: the welcome guide or a duplicate.
  title?: string;
  /// Marks the text as the reader's own change, as a duplicate's is.
  edited?: boolean;
}

export interface WriteResult {
  ok: boolean;
  error?: string;
  /// Nothing was written because the file is no longer there to write:
  /// it went to the Trash, or was renamed, and the news is on its way.
  /// No failure to tell the reader of.
  withheld?: boolean;
}

export interface SaveAsRequest {
  title: string;
  text: string;
  /// Where the save panel starts: the folder the document came from.
  directory: string | null;
}

export interface SessionContents {
  files: string[];
  selected: string | null;
}

export interface ImageImportResult {
  paths: string[];
  error?: string;
}

export interface ExportRequest {
  title: string;
  markdown: string;
  filePath: string | null;
}

export interface WindowDocumentInfo {
  title: string;
  filePath: string | null;
  edited: boolean;
}

export interface MenuState {
  hasDocument: boolean;
  hasFile: boolean;
  documentCount: number;
  viewMode: ViewMode;
}

export type MenuCommand =
  | { name: "new" }
  | { name: "close" }
  | { name: "save" }
  | { name: "duplicate" }
  | { name: "rename" }
  | { name: "move" }
  | { name: "export-pdf" }
  | { name: "export-html" }
  | { name: "find" }
  | { name: "find-next" }
  | { name: "find-previous" }
  | { name: "find-replace" }
  | { name: "bold" }
  | { name: "italic" }
  | { name: "underline" }
  | { name: "strikethrough" }
  | { name: "link" }
  | { name: "view-mode"; mode: ViewMode }
  | { name: "next-tab" }
  | { name: "previous-tab" };
