import type { FileText, TextEncoding } from "../shared/ipc";
import type { WindowContext } from "./context";
import { type ScrollSync, startingScroll } from "./scroll-sync";

type Listener = () => void;

/// How long the text rests before it is written, as the native app writes
/// soon after you stop typing. Leaving the window or closing writes at once.
const autosaveDelay = 2000;

/// A Markdown file, or a new document that has none yet: its text, what was
/// last written and when, and the file it lives in. What NSDocument keeps
/// for the native app, autosave in place included.
export class LaudaDocument {
  readonly id = crypto.randomUUID();
  filePath: string | null;
  text: string;
  /// The text the file held when it was last read or written, and when
  /// that was: what the status bar reads to say "Saved".
  savedText: string | null;
  savedDate: Date | null = null;
  /// How the text goes back to its file, as it came (features/F03,
  /// ENCODING-01.2), or null when the app isn't sure how the file was
  /// written: the document is read-only then, and nothing is ever written to
  /// its file (ENCODING-01.3, ENCODING-01.6).
  encoding: TextEncoding | null;
  /// A document without a file compares with the text it was made with (the
  /// welcome guide's), so opening and closing it asks nothing; one made as
  /// the reader's own change, a duplicate, is edited from the start.
  private readonly baseline: string;
  private startsEdited: boolean;
  private untitledTitle: string;
  scrollSync: ScrollSync = startingScroll();
  /// Whether this document's panes scroll together. The chain on the
  /// divider parts them, to read one place while writing in another, and
  /// joins them again; a document opens with them joined.
  scrollsLinked = true;
  /// Whether each pane has more than fits in it. The chain shows only
  /// while both have: joined or apart makes no difference to a pane with
  /// nowhere to scroll, as a scroll bar makes none.
  editorScrollable = false;
  previewScrollable = false;

  get panesScroll(): boolean {
    return this.editorScrollable && this.previewScrollable;
  }

  private readonly listeners = new Set<Listener>();
  private autosaveTimer: number | undefined;
  private writing: Promise<void> = Promise.resolve();
  /// A failed write was reported, and the writes made on their own after it
  /// (the timer, leaving the window) fail the same way and say nothing until
  /// one gets through. The error box takes the focus, and leaving the window
  /// writes: each box wrote again and showed another, without end.
  private failureShown = false;
  /// Set while the reader chooses between their text and a file another
  /// app changed: nothing is written until they have.
  private writesAreHeld = false;
  /// Whether the file is in the Trash (features/F01, TRASH-01). The text
  /// takes no edits and nothing is written there; an edit made just before
  /// the file went is kept, and saved once it is back.
  isInTrash = false;

  constructor(
    private readonly context: WindowContext,
    options: {
      filePath: string | null;
      text: string;
      title: string;
      edited?: boolean;
      encoding?: TextEncoding | null;
    },
  ) {
    this.filePath = options.filePath;
    this.text = options.text;
    // Left out for a document without a file, which is saved in UTF-8.
    this.encoding = options.encoding === undefined ? "utf-8" : options.encoding;
    this.savedText = options.filePath ? options.text : null;
    this.baseline = options.text;
    this.startsEdited = options.edited ?? false;
    this.untitledTitle = options.title;
  }

  get title(): string {
    if (!this.filePath) return this.untitledTitle;
    return this.filePath.split(/[\\/]/).pop() ?? this.filePath;
  }

  get isReadOnly(): boolean {
    return this.encoding === null;
  }

  /// Whether the text takes no edits and nothing is written to the file: it
  /// is in the Trash, or the app isn't sure how it was written.
  get isLocked(): boolean {
    return this.isInTrash || this.isReadOnly;
  }

  /// Whether the document holds this text of its file, in this encoding.
  holds(file: FileText): boolean {
    return this.text === file.text && this.encoding === file.encoding;
  }

  get folder(): string | null {
    if (!this.filePath) return null;
    return this.filePath.replace(/[\\/][^\\/]*$/, "");
  }

  /// Whether closing could lose something: text not yet written to its
  /// file, or a new document changed since it was made.
  get isEdited(): boolean {
    if (this.filePath) return this.text !== this.savedText;
    return this.startsEdited || this.text !== this.baseline;
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notifyChanged(): void {
    for (const listener of this.listeners) listener();
  }

  /// What typing does: the text changes and the autosave is scheduled.
  edit(text: string): void {
    if (text === this.text || this.isLocked) return;
    this.text = text;
    this.notifyChanged();
    this.scheduleAutosave();
  }

  /// The file's text, read again (a revert, another program's change, the
  /// file back from the Trash), and the encoding it goes back in now: a file
  /// another program wrote anew may take edits now, or no longer.
  replaceText(file: FileText): void {
    this.text = file.text;
    this.savedText = file.text;
    this.savedDate = new Date();
    this.encoding = file.encoding;
    this.notifyChanged();
  }

  private scheduleAutosave(): void {
    if (!this.filePath || this.writesAreHeld || this.isLocked) return;
    window.clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(() => void this.autosave("unasked"), autosaveDelay);
  }

  /// Writes the file if its text changed; used on a timer, when the window
  /// loses focus and before closing. A failure is always said when the write
  /// was asked for (closing, a rename), once when it wasn't.
  async autosave(reason: "asked" | "unasked" = "asked"): Promise<boolean> {
    window.clearTimeout(this.autosaveTimer);
    if (this.writesAreHeld) return false;
    if (!this.filePath || this.text === this.savedText) return true;
    // Nothing to write into the Trash, and nothing to say about it: the
    // notice says it, and the edit waits for the file to come back. Nor
    // over a file the app isn't sure how to read (ENCODING-01.6).
    if (this.isInTrash || this.encoding === null) return true;
    return this.write(this.filePath, this.encoding, reason);
  }

  /// ⌘S: a document with a file writes it now; a new one asks where.
  async save(): Promise<boolean> {
    if (this.isLocked) return false;
    if (!this.filePath) return this.saveAs();
    const ok = await this.autosave();
    if (ok) {
      this.savedDate = new Date();
      this.notifyChanged();
    }
    return ok;
  }

  async saveAs(): Promise<boolean> {
    const path = await this.context.lauda.invoke("doc:save-as", {
      title: this.title,
      text: this.text,
      directory: this.folder,
    });
    if (!path) return false;
    this.filePath = path;
    // As the main process writes a new file (ENCODING-01.10), whatever the
    // encoding of a file this document once had.
    this.encoding = "utf-8";
    this.savedText = this.text;
    this.savedDate = new Date();
    this.notifyChanged();
    return true;
  }

  /// Writes one text at a time, taken once, so an edit arriving mid-write
  /// isn't recorded as saved.
  private write(filePath: string, encoding: TextEncoding, reason: "asked" | "unasked"): Promise<boolean> {
    const written = this.text;
    const result = this.writing.then(async () => {
      const { lauda, t } = this.context;
      const outcome = await lauda.invoke("doc:write", filePath, written, encoding);
      // The file went to the Trash, or was renamed, before the news of it
      // came: no failure, and the edit stays to be written when it is back
      // or under its new name.
      if (outcome.withheld) return false;
      if (!outcome.ok) {
        if (reason === "asked" || !this.failureShown) {
          this.failureShown = true;
          await lauda.invoke("doc:show-error", t("Couldn't save “%@”", this.title), outcome.error ?? "");
        }
        return false;
      }
      this.failureShown = false;
      if (this.filePath === filePath) {
        this.savedText = written;
        this.savedDate = new Date();
        this.notifyChanged();
      }
      return true;
    });
    this.writing = result.then(() => undefined);
    return result;
  }

  /// Holds every write, the autosave's included, until `releaseWrites`.
  holdWrites(): void {
    this.writesAreHeld = true;
    window.clearTimeout(this.autosaveTimer);
  }

  releaseWrites(): void {
    this.writesAreHeld = false;
  }

  /// The file went to the Trash.
  trashed(): void {
    if (this.isInTrash) return;
    this.isInTrash = true;
    window.clearTimeout(this.autosaveTimer);
    this.notifyChanged();
  }

  /// The file is back where it was.
  putBack(): void {
    if (!this.isInTrash) return;
    this.isInTrash = false;
    this.notifyChanged();
  }

  /// The file was deleted from the Trash and the document had edits kept:
  /// it becomes a new document holding them, to be saved somewhere or let
  /// go as any new document is.
  becomeUntitled(title: string): void {
    this.filePath = null;
    this.savedText = null;
    this.savedDate = null;
    this.untitledTitle = title;
    this.startsEdited = true;
    this.isInTrash = false;
    this.notifyChanged();
  }

  /// The file moved (Rename, Move To): the document follows it.
  moved(to: string): void {
    this.filePath = to;
    this.notifyChanged();
    // An edit whose write was held back under the old name goes under the new one.
    if (this.isEdited) this.scheduleAutosave();
  }
}
