import { afterDeletedFromTrash, afterPutBack } from "../shared/document";
import type { FileText, MenuCommand, OpenDocument, SessionContents } from "../shared/ipc";
import { modeChangeMs } from "../shared/layout";
import { nextPreviewWidthLevel, previewWidthShowing, type Settings, type ViewMode } from "../shared/settings";
import { TabList } from "../shared/tab-list";
import type { WindowContext } from "./context";
import { LaudaDocument } from "./document";
import { DocumentView } from "./document-view";

type Listener = () => void;

/// Where the keyboard goes when a tab or a view mode is chosen: into the
/// document's panes (a click, a menu, a shortcut), or nowhere, left where
/// it is (the tabs and the view modes walked with the arrows, which keep
/// the keyboard on them).
export type KeyboardAfterChoice = "follows" | "stays";

/// The menu commands about a document rather than the window.
type DocumentCommand = Exclude<MenuCommand, { name: "new" | "view-mode" | "next-tab" | "previous-tab" }>;

/// How long a tab takes to come or go, which the title bar waits for: the
/// same as a change of layout, since the two often run together.
export const tabAnimation = modeChangeMs;
/// How long the title bar takes to change its layout before the tabs show.
const titleBarSettling = 120;

/// A file name without its extension, the way a copy or an export is named
/// after the document ("notes.md" becomes "notes").
function withoutExtension(title: string): string {
  return title.replace(/\.[^.]+$/, "");
}

/// The window's documents and the tabs they show as (Workspace.swift): each
/// document keeps panes of its own, and selecting a tab brings its panes
/// forward, which is why switching is instant.
export class Workspace {
  /// The tabs and the one showing; which takes over when one closes is the
  /// list's rule (TabList, as natively).
  private readonly tabs = new TabList<LaudaDocument>();
  /// The document whose panes last took the keyboard.
  private focusedId: string | null = null;

  get documents(): readonly LaudaDocument[] {
    return this.tabs.items;
  }

  get selected(): LaudaDocument | null {
    return this.tabs.selected;
  }
  viewMode: ViewMode;
  settings: Settings;
  /// Whether the title bar is laid out for tabs, and whether they have come
  /// into view: with the second document the layout changes at once and the
  /// tabs fade in a moment later; back to one, they fade out first.
  showsTabs = false;
  tabsAreIn = false;
  /// Off while the app quits: documents closing then are not the reader
  /// closing tabs, and the next launch should bring them back.
  private remembersSession = true;

  private readonly views = new Map<string, DocumentView>();
  /// Documents whose file another app changed while they had changes of
  /// their own, with what the file holds now, while the reader chooses.
  private readonly conflicts = new Map<LaudaDocument, FileText>();
  private readonly listeners = new Set<Listener>();
  private readonly container: HTMLElement;
  private sessionTimer: number | undefined;

  constructor(
    private readonly context: WindowContext,
    container: HTMLElement,
    settings: Settings,
  ) {
    this.container = container;
    this.settings = settings;
    this.viewMode = settings.lastViewMode;
  }

  onChange(listener: Listener): void {
    this.listeners.add(listener);
  }

  private notifyChanged(): void {
    for (const listener of this.listeners) listener();
    this.reportToMain();
  }

  view(document: LaudaDocument): DocumentView | undefined {
    return this.views.get(document.id);
  }

  get previewWidth() {
    return previewWidthShowing(this.settings.previewWidthLevel, this.viewMode);
  }

  // MARK: - Tabs

  open(request: OpenDocument): void {
    if (request.filePath) {
      const existing = this.documents.find((document) => document.filePath === request.filePath);
      if (existing) {
        this.select(existing);
        return;
      }
    }
    const document = new LaudaDocument(this.context, {
      filePath: request.filePath,
      text: request.text,
      title: request.title ?? this.nextUntitledTitle(),
      edited: request.edited,
      encoding: request.encoding,
    });
    this.add(document);
  }

  /// Brings the tab of an open file forward. A file without a tab stays
  /// without one: this never opens anything.
  selectFile(filePath: string): void {
    const document = this.documents.find((candidate) => candidate.filePath === filePath);
    if (document) this.select(document);
  }

  newDocument(): void {
    this.add(
      new LaudaDocument(this.context, {
        filePath: null,
        text: "",
        encoding: "utf-8",
        title: this.nextUntitledTitle(),
      }),
    );
  }

  /// "Untitled", then "Untitled 2" and on, as a document app names them.
  private nextUntitledTitle(): string {
    const base = this.context.t("Untitled");
    const taken = new Set(this.documents.filter((d) => !d.filePath).map((d) => d.title));
    if (!taken.has(base)) return base;
    for (let number = 2; ; number++) {
      const title = `${base} ${number}`;
      if (!taken.has(title)) return title;
    }
  }

  add(document: LaudaDocument): void {
    this.tabs.add(document);
    const view = new DocumentView(this.context, document, this);
    this.views.set(document.id, view);
    this.container.append(view.element);
    document.onChange(() => this.notifyChanged());
    if (document.filePath) {
      void this.context.lauda.invoke(
        "doc:watch",
        document.filePath,
        document.savedText ?? document.text,
        document.encoding,
      );
    }
    this.tabsChanged();
    this.showSelected();
  }

  /// A tab dropped at `index` among the others: the order the strip shows,
  /// the tab keys walk and the session keeps.
  moveTab(document: LaudaDocument, index: number): void {
    if (!this.tabs.contains(document)) return;
    this.tabs.move(document, index);
    this.notifyChanged();
  }

  select(document: LaudaDocument, keyboard: KeyboardAfterChoice = "follows"): void {
    if (!this.tabs.contains(document)) return;
    this.tabs.select(document);
    this.showSelected(keyboard);
  }

  /// The selected document's panes show, and take the keyboard when they
  /// weren't the ones that had it, unless it stays where it is.
  private showSelected(keyboard: KeyboardAfterChoice = "follows"): void {
    const document = this.tabs.selected;
    for (const [id, view] of this.views) view.setVisible(id === document?.id);
    if (keyboard === "follows") {
      if (document && document.id !== this.focusedId) this.views.get(document.id)?.focus();
      this.focusedId = document?.id ?? null;
    }
    this.notifyChanged();
  }

  selectNext(): void {
    this.step(1);
  }

  selectPrevious(): void {
    this.step(-1);
  }

  private step(offset: number): void {
    if (!this.selected || this.documents.length < 2) return;
    const index = this.documents.indexOf(this.selected);
    const count = this.documents.length;
    const next = this.documents[(index + offset + count) % count];
    if (next) this.select(next);
  }

  /// Closes a tab, letting the document have its say first: a file is
  /// written, and a new document with text in it asks whether to keep it.
  async close(document: LaudaDocument): Promise<boolean> {
    if (!this.documents.includes(document)) return true;
    if (!(await this.canClose(document))) return false;
    this.remove(document);
    return true;
  }

  /// A tab the reader closes. The last one takes the window with it, as in
  /// the native app, and that ends the app; the next launch opens a new
  /// document, there being no tabs to bring back.
  async closeTab(document: LaudaDocument): Promise<void> {
    if (!(await this.close(document))) return;
    if (this.documents.length > 0) return;
    // The session, now without tabs, goes out at once: closing the window
    // stops it being written, as quitting does, before its pause is over,
    // and the last tab would come back at the next launch.
    await this.storeSessionNow();
    await this.context.lauda.invoke("window:close");
  }

  private async canClose(document: LaudaDocument): Promise<boolean> {
    if (document.isInTrash && document.isEdited && document.filePath) {
      // The edit kept out of the Trash has nowhere to be saved: closing
      // loses it, which is asked with its tab in front (TRASH-01.12).
      this.select(document);
      return this.context.lauda.invoke("doc:ask-close-in-trash", document.filePath, document.title);
    }
    if (document.filePath) return document.autosave();
    if (!document.isEdited) return true;
    // Whether to keep the text is asked with its tab in front.
    this.select(document);
    const answer = await this.context.lauda.invoke("doc:ask-save-changes", document.title);
    if (answer === "cancel") return false;
    if (answer === "dontSave") return true;
    return document.saveAs();
  }

  private remove(document: LaudaDocument): void {
    if (!this.tabs.contains(document)) return;
    this.tabs.remove(document);
    this.views.get(document.id)?.destroy();
    this.views.delete(document.id);
    if (document.filePath) void this.context.lauda.invoke("doc:unwatch", document.filePath);
    this.showSelected();
    this.tabsChanged();
  }

  /// The window is closing, which quits the app, or the app quits: every
  /// document in turn. The tabs stay in the session, so they come back
  /// next time.
  async closeEverything(): Promise<boolean> {
    this.remembersSession = false;
    for (const document of [...this.documents]) {
      const ok = await this.canClose(document);
      if (!ok) {
        this.remembersSession = true;
        this.notifyChanged();
        return false;
      }
    }
    return true;
  }

  /// The title bar's layout follows the number of documents; on the way
  /// back to one, it waits for the tabs to fade out.
  private tabsChanged(): void {
    const wantsTabs = this.documents.length >= 2;
    if (wantsTabs === this.showsTabs) return;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      this.showsTabs = wantsTabs;
      this.tabsAreIn = wantsTabs;
    } else if (wantsTabs) {
      this.showsTabs = true;
      window.setTimeout(() => {
        if (!this.showsTabs) return;
        this.tabsAreIn = true;
        this.notifyChanged();
      }, titleBarSettling);
    } else {
      // The strip itself holds still: its tabs are what fades, and the bar
      // changes its layout once they have.
      window.setTimeout(() => {
        if (this.documents.length >= 2) return;
        this.showsTabs = false;
        this.tabsAreIn = false;
        this.notifyChanged();
      }, tabAnimation);
    }
  }

  // MARK: - View mode and settings

  setViewMode(mode: ViewMode, keyboard: KeyboardAfterChoice = "follows"): void {
    if (mode === this.viewMode) return;
    this.viewMode = mode;
    void this.context.lauda.invoke("settings:set", { lastViewMode: mode });
    for (const [id, view] of this.views) {
      view.setViewMode(mode, id === this.selected?.id);
    }
    if (keyboard === "follows" && this.selected) this.views.get(this.selected.id)?.focus();
    this.notifyChanged();
  }

  cycleWidth(): void {
    const level = nextPreviewWidthLevel(this.previewWidth.level);
    void this.context.lauda.invoke("settings:set", { previewWidthLevel: level });
  }

  setSplitFraction(fraction: number): void {
    this.settings = { ...this.settings, splitFraction: fraction };
    for (const view of this.views.values()) view.setSplit(fraction);
  }

  storeSplitFraction(): void {
    void this.context.lauda.invoke("settings:set", { splitFraction: this.settings.splitFraction });
  }

  applySettings(settings: Settings): void {
    this.settings = settings;
    for (const view of this.views.values()) view.applySettings(settings);
    this.notifyChanged();
  }

  // MARK: - Commands

  /// A command from the menus: the window's own here, the rest for the
  /// selected document.
  async perform(command: MenuCommand): Promise<void> {
    switch (command.name) {
      case "new":
        this.newDocument();
        return;
      case "view-mode":
        this.setViewMode(command.mode);
        return;
      case "next-tab":
        this.selectNext();
        return;
      case "previous-tab":
        this.selectPrevious();
        return;
      default:
        await this.performOnSelected(command);
    }
  }

  /// What the selected document's file goes through here; its panes' own
  /// commands (find, formatting) go to its view.
  private async performOnSelected(command: DocumentCommand): Promise<void> {
    const document = this.selected;
    const view = document ? this.views.get(document.id) : undefined;
    if (!document || !view) return;
    switch (command.name) {
      case "close":
        await this.closeTab(document);
        return;
      case "save":
        await document.save();
        return;
      case "duplicate":
        this.open({
          filePath: null,
          text: document.text,
          // A copy is a new file, saved in UTF-8 whatever the original's
          // encoding (ENCODING-01.10).
          encoding: "utf-8",
          title: this.context.t("%@ copy", withoutExtension(document.title)),
          edited: true,
        });
        return;
      case "rename":
      case "move": {
        // The file isn't where the document says while it is in the Trash.
        if (!document.filePath || document.isInTrash) return;
        await document.autosave();
        const from = document.filePath;
        const to = await this.context.lauda.invoke(command.name === "rename" ? "doc:rename" : "doc:move", from);
        if (!to) return;
        void this.context.lauda.invoke("doc:unwatch", from);
        document.moved(to);
        void this.context.lauda.invoke("doc:watch", to, document.savedText ?? document.text, document.encoding);
        view.fileMoved();
        return;
      }
      case "export-pdf":
      case "export-html":
        await this.context.lauda.invoke(command.name === "export-pdf" ? "export:pdf" : "export:html", {
          title: withoutExtension(document.title),
          markdown: document.text,
          filePath: document.filePath,
        });
        return;
      default:
        view.perform(command);
    }
  }

  /// Another app changed an open file. The tab shows the new text, unless
  /// the reader has changes of their own waiting to be written: then, as
  /// NSDocument does, they choose which to keep, and nothing is written
  /// over the file until they have. The text shown takes its encoding with
  /// it: written anew in one the app is sure of, a read-only file takes
  /// edits, and the other way round (ENCODING-01.1, ENCODING-01.3).
  async fileChangedOnDisk(filePath: string, file: FileText): Promise<void> {
    const document = this.documents.find((d) => d.filePath === filePath);
    if (!document || document.holds(file)) return;
    if (this.conflicts.has(document)) {
      // Changed again while the question is up: the answer is about this.
      this.conflicts.set(document, file);
      return;
    }
    if (!document.isEdited) {
      this.views.get(document.id)?.replaceText(file);
      return;
    }
    this.conflicts.set(document, file);
    document.holdWrites();
    this.select(document);
    const answer = await this.context.lauda.invoke("doc:ask-changed-elsewhere", document.title);
    const onDisk = this.conflicts.get(document) ?? file;
    this.conflicts.delete(document);
    document.releaseWrites();
    if (answer === "revert") this.views.get(document.id)?.replaceText(onDisk);
    else await document.autosave();
  }

  // MARK: - The Trash (features/F01, TRASH-01)

  fileTrashed(filePath: string): void {
    this.documents.find((d) => d.filePath === filePath)?.trashed();
  }

  /// Back from the Trash. With nothing unsaved the file is read again; an
  /// edit kept is saved when the file is as the document last knew it,
  /// and asked about when the file changed too. Until the answer nothing
  /// is written, and another change meanwhile is what "Use the File" takes.
  async filePutBack(filePath: string, file: FileText): Promise<void> {
    const document = this.documents.find((d) => d.filePath === filePath);
    if (!document) return;
    document.putBack();
    const view = this.views.get(document.id);
    const next = afterPutBack(document, file);
    if (next === "read") {
      // A file read-only for its encoding stays so, unless it is written in
      // one the app is sure of now (ENCODING-01.6).
      if (!document.holds(file)) view?.replaceText(file);
      return;
    }
    if (next === "save") {
      await document.autosave();
      return;
    }
    if (this.conflicts.has(document)) {
      this.conflicts.set(document, file);
      return;
    }
    this.conflicts.set(document, file);
    document.holdWrites();
    this.select(document);
    const answer = await this.context.lauda.invoke("doc:ask-changed-in-trash", document.title);
    const onDisk = this.conflicts.get(document) ?? file;
    this.conflicts.delete(document);
    document.releaseWrites();
    // Thrown away again before the answer: the edit stays kept.
    if (document.isInTrash || document.filePath !== filePath) return;
    if (answer === "useFile") view?.replaceText(onDisk);
    else await document.autosave();
  }

  /// Deleted from the Trash: nothing is left to put back. A document with
  /// nothing to lose closes; one with an edit kept becomes untitled.
  async fileGoneFromTrash(filePath: string): Promise<void> {
    const document = this.documents.find((d) => d.filePath === filePath);
    if (!document) return;
    if (afterDeletedFromTrash(document) === "close") {
      await this.closeTab(document);
      return;
    }
    document.becomeUntitled(this.nextUntitledTitle());
  }

  /// Another program renamed the file in its folder (TRASH-01.8): the
  /// document follows it, as it does a rename made here.
  fileRenamed(from: string, to: string): void {
    const document = this.documents.find((d) => d.filePath === from);
    if (!document) return;
    document.moved(to);
    this.views.get(document.id)?.fileMoved();
  }

  /// Writes every document with a file; the window lost focus.
  flushAutosaves(): void {
    for (const document of this.documents) void document.autosave("unasked");
  }

  // MARK: - What the main process mirrors

  /// What was last sent, so a keystroke that changes none of it sends nothing.
  private reported = { window: "", menu: "", session: "" };

  private reportToMain(): void {
    const document = this.selected;
    const windowInfo = {
      title: document?.title ?? "Lauda",
      filePath: document?.filePath ?? null,
      edited: document?.isEdited ?? false,
    };
    const menu = {
      hasDocument: !!document,
      // Rename and Move To have no file to act on while it is in the Trash.
      hasFile: !!document?.filePath && !document.isInTrash,
      documentCount: this.documents.length,
      viewMode: this.viewMode,
    };
    const session = this.session();
    const windowKey = JSON.stringify(windowInfo);
    if (windowKey !== this.reported.window) {
      this.reported.window = windowKey;
      void this.context.lauda.invoke("window:set-document", windowInfo);
    }
    const menuKey = JSON.stringify(menu);
    if (menuKey !== this.reported.menu) {
      this.reported.menu = menuKey;
      void this.context.lauda.invoke("menu:set-state", menu);
    }
    const sessionKey = JSON.stringify(session);
    if (this.remembersSession && sessionKey !== this.reported.session) {
      window.clearTimeout(this.sessionTimer);
      this.sessionTimer = window.setTimeout(() => {
        if (!this.remembersSession) return;
        this.reported.session = sessionKey;
        void this.context.lauda.invoke("session:store", session);
      }, 150);
    }
  }

  /// The files open, in tab order, and the one in front.
  private session(): SessionContents {
    return {
      files: this.documents.flatMap((d) => (d.filePath ? [d.filePath] : [])),
      selected: this.selected?.filePath ?? null,
    };
  }

  /// The session written without waiting for the pause after a change.
  private async storeSessionNow(): Promise<void> {
    window.clearTimeout(this.sessionTimer);
    const session = this.session();
    this.reported.session = JSON.stringify(session);
    await this.context.lauda.invoke("session:store", session);
  }
}
