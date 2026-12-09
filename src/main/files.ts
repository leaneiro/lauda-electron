import { existsSync, type FSWatcher, watch } from "node:fs";
import { readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isInsideTrash, type TrashPlaces } from "../shared/document";
import type { FileText, TextEncoding } from "../shared/ipc";
import { logFailure } from "./log";
import { type FileIdentity, findIn, findInTrash, identityOf, isSameFile, trashPlacesOf } from "./trash";

// MARK: - Encodings (features/F03, ENCODING-01)

const utf8Mark = [0xef, 0xbb, 0xbf];
const utf16LittleEndianMark = [0xff, 0xfe];
const utf16BigEndianMark = [0xfe, 0xff];
/// UTF-32's marks. FF FE 00 00 starts UTF-32, not UTF-16 with a NUL first.
const utf32LittleEndianMark = [0xff, 0xfe, 0x00, 0x00];
const utf32BigEndianMark = [0x00, 0x00, 0xfe, 0xff];

/// The encodings a file tells by its byte order mark that the app writes
/// back, with the name TextDecoder knows each by.
const markedEncodings: { mark: number[]; encoding: TextEncoding; label: string }[] = [
  { mark: utf8Mark, encoding: "utf-8-bom", label: "utf-8" },
  { mark: utf16LittleEndianMark, encoding: "utf-16le", label: "utf-16le" },
  { mark: utf16BigEndianMark, encoding: "utf-16be", label: "utf-16be" },
];

const textEncodings: readonly TextEncoding[] = ["utf-8", ...markedEncodings.map(({ encoding }) => encoding)];

/// Whether a value the window sent is an encoding the app writes: a type
/// is no check at run time.
export function isTextEncoding(value: unknown): value is TextEncoding {
  return textEncodings.includes(value as TextEncoding);
}

const replacementCharacter = String.fromCharCode(0xfffd);

/// The web's "latin1" is Windows-1252, which is ISO 8859-1 with the curly
/// quotes, the dashes, the ellipsis and \u20AC where ISO 8859-1 has control
/// characters (ENCODING-01.8).
const windows1252 = new TextDecoder("windows-1252");

function startsWith(data: Uint8Array, mark: readonly number[]): boolean {
  return data.length >= mark.length && mark.every((byte, index) => data[index] === byte);
}

/// The text, or null when the bytes aren't all of the encoding. TextDecoder
/// drops the encoding's own byte order mark at the start.
function decodeStrictly(data: Uint8Array, label: string): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

/// UTF-32, which TextDecoder doesn't read: four bytes a character, and the
/// replacement character for four that are none, or a short end.
function decodeUTF32(data: Uint8Array, littleEndian: boolean): string {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const characters: string[] = [];
  for (let at = 0; at < data.length; at += 4) {
    const code = at + 4 <= data.length ? view.getUint32(at, littleEndian) : -1;
    const isCharacter = code >= 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    characters.push(isCharacter ? String.fromCodePoint(code) : replacementCharacter);
  }
  return characters.join("");
}

/// UTF-8 with some bytes that aren't: read as UTF-8, each of those bytes
/// a replacement character, when at least one character takes more than a
/// byte (ENCODING-01.9). With none, nothing says it is UTF-8, and it is
/// read as Windows-1252 (ENCODING-01.8).
function decodeUnsure(data: Uint8Array): string {
  const asUTF8 = new TextDecoder("utf-8").decode(data);
  for (let index = 0; index < asUTF8.length; index++) {
    const code = asUTF8.charCodeAt(index);
    if (code >= 0x80 && code !== 0xfffd) return asUTF8;
  }
  return windows1252.decode(data);
}

/// A file's text, and the encoding it goes back in when the app is sure of
/// it: UTF-8 with no byte order mark and no zero byte, UTF-8 with its mark,
/// UTF-16 with its mark, or nothing at all (ENCODING-01.1). Anything else is
/// read as best it can be, to be shown read-only (ENCODING-01.3): UTF-32 as
/// UTF-32, zero bytes with no mark (UTF-16 without one, a binary) as
/// Windows-1252, and what was nearly UTF-8 as decodeUnsure says.
export function decodeText(data: Uint8Array): FileText {
  if (startsWith(data, utf32LittleEndianMark)) return unsure(decodeUTF32(data.subarray(4), true));
  if (startsWith(data, utf32BigEndianMark)) return unsure(decodeUTF32(data.subarray(4), false));
  for (const { mark, encoding, label } of markedEncodings) {
    if (!startsWith(data, mark)) continue;
    const text = decodeStrictly(data, label);
    return text === null ? unsure(new TextDecoder(label).decode(data)) : { text, encoding };
  }
  if (data.includes(0)) return unsure(windows1252.decode(data));
  const text = decodeStrictly(data, "utf-8");
  return text === null ? unsure(decodeUnsure(data)) : { text, encoding: "utf-8" };
}

/// A text the app isn't sure of. A zero byte is no text, and shows as the
/// replacement character, as the preview shows it anyway (CommonMark
/// replaces it): a copy of the text then has no zero byte either, and reads
/// back with certainty (ENCODING-01.10).
function unsure(text: string): FileText {
  return { text: text.replaceAll("\0", replacementCharacter), encoding: null };
}

/// The text as its file's bytes, in the encoding it came in, byte order mark
/// and all (ENCODING-01.2): read again, they give the same text.
export function encodeText(text: string, encoding: TextEncoding): Uint8Array {
  switch (encoding) {
    case "utf-8":
      return Buffer.from(text, "utf8");
    case "utf-8-bom":
      return Buffer.concat([Buffer.from(utf8Mark), Buffer.from(text, "utf8")]);
    case "utf-16le":
      return Buffer.concat([Buffer.from(utf16LittleEndianMark), Buffer.from(text, "utf16le")]);
    case "utf-16be":
      return Buffer.concat([Buffer.from(utf16BigEndianMark), Buffer.from(text, "utf16le").swap16()]);
    default:
      // The requests check the encoding first (isTextEncoding): anything
      // else is a bug.
      throw new Error("Not an encoding the app writes");
  }
}

export async function readText(filePath: string): Promise<FileText> {
  return decodeText(await readFile(filePath));
}

/// Windows refuses, for a moment, to replace a file another program holds
/// open (an antivirus, the search indexer, a sync client), and these are
/// the codes it says so with. It lets go within tens of milliseconds, so
/// the step is tried again rather than the save failing.
const transientCodes = new Set(["EPERM", "EBUSY", "EACCES"]);

export async function retryingTransientErrors<T>(
  operation: () => Promise<T>,
  delays: readonly number[] = [10, 30, 60, 120, 250],
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      const delay = delays[attempt];
      if (delay === undefined || !code || !transientCodes.has(code)) throw error;
      await sleep(delay);
    }
  }
}

/// Writes through a temporary file in the same folder and renames it over
/// the file, so a crash or a full disk never leaves half a file: a
/// document's text, or an exported page or PDF. The file keeps its
/// permissions when it existed. A file that is a symbolic link is written
/// where the link points, so the link stays a link rather than becoming a
/// copy of the file it pointed to.
export async function writeAtomically(filePath: string, contents: string | Uint8Array): Promise<void> {
  const target = await realpath(filePath).catch(() => filePath);
  const temporary = join(dirname(target), `.${basename(target)}.lauda-${process.pid}-${Date.now()}.tmp`);
  let mode: number | undefined;
  try {
    mode = (await stat(target)).mode;
  } catch {
    // A new file: it takes the folder's defaults.
  }
  try {
    await writeFile(temporary, contents, { encoding: "utf8", mode });
    await retryingTransientErrors(() => rename(temporary, target));
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/// What the watcher tells of a document's file.
export interface DocumentWatcherEvents {
  /// Another program changed the text, or the encoding it was written in.
  changed: (filePath: string, file: FileText) => void;
  /// The file went to the Trash.
  trashed: (filePath: string) => void;
  /// The file is back where it was, with this text.
  putBack: (filePath: string, file: FileText) => void;
  /// The file left the Trash without coming back: deleted for good.
  goneFromTrash: (filePath: string) => void;
  /// Another program renamed the file in its folder. The watcher goes on
  /// watching it under the new name.
  renamed: (from: string, to: string) => void;
}

interface WatchedFile {
  folderWatcher?: FSWatcher;
  trashWatcher?: FSWatcher;
  timer?: NodeJS.Timeout;
  /// What the file was last known to hold: the window's text when watching
  /// begins, and each time the app writes it or another program changes it.
  lastWritten?: FileText;
  /// How often watching the folder failed: after the first, the next look
  /// at every file (checkAll) tries once more, then no more; the file is
  /// still looked at when the window comes forward.
  watchFailures?: number;
  identity: FileIdentity | null;
  /// Where the file is while it is in the Trash.
  trashedAt?: string;
}

/// Watches open documents for what other programs do to their files:
/// a change of text, a rename in its folder, and the way to the Trash and
/// back. The editor's own writes are recognized by their text and
/// ignored. A file is followed by which file it is, not by its name, and
/// the Trash is looked into only when a document's file disappears.
export class DocumentWatcher {
  private readonly files = new Map<string, WatchedFile>();
  /// Where a file was before it left the Trash for good: a write still on
  /// its way there (asked before the window heard) would make it again.
  /// Kept until a file there is watched anew.
  private readonly goneForGood = new Set<string>();

  constructor(
    private readonly events: DocumentWatcherEvents,
    private readonly placesOf: (filePath: string) => TrashPlaces = trashPlacesOf,
  ) {}

  /// The app wrote `written` to the file: the news of it is not another
  /// program's change. Noted once the write is done, never before, so a
  /// write that failed leaves the text the file really holds; the news
  /// comes a moment later (see scheduleCheck). A write replaces the file
  /// with a new one (see writeAtomically): which file it is is asked again.
  async noteWritten(filePath: string, written: FileText): Promise<void> {
    const entry = this.files.get(filePath);
    if (!entry) return;
    entry.lastWritten = written;
    // Gone again already: which file it was is still the best guess.
    entry.identity = (await identityOf(filePath)) ?? entry.identity;
  }

  /// Starts watching, from the text the window was given: a change made
  /// between the opening and now is told as one. Without it (a file
  /// renamed elsewhere), from what the file holds now.
  watch(filePath: string, known?: FileText): void {
    this.goneForGood.delete(filePath);
    let entry = this.files.get(filePath);
    if (!entry) {
      entry = { identity: null };
      this.files.set(filePath, entry);
    }
    if (entry.folderWatcher) return;
    this.watchFolderOf(filePath, entry);
    const watched = entry;
    // What the window holds is no news: without it, the first look (a
    // write that failed, the window coming forward) would take the text
    // opened for another program's change.
    if (known) {
      watched.lastWritten ??= known;
    } else {
      void readText(filePath)
        .then((file) => {
          watched.lastWritten ??= file;
        })
        .catch(() => {});
    }
    void identityOf(filePath).then((identity) => {
      watched.identity ??= identity;
      // Opened from inside the Trash: there from the start.
      if (
        isInsideTrash(filePath, this.placesOf(filePath)) &&
        !watched.trashedAt &&
        this.files.get(filePath) === watched
      ) {
        watched.trashedAt = filePath;
        this.events.trashed(filePath);
      }
    });
  }

  private watchFolderOf(filePath: string, entry: WatchedFile): void {
    entry.folderWatcher = this.watchFolder(
      dirname(filePath),
      basename(filePath),
      () => this.scheduleCheck(filePath),
      () => {
        entry.folderWatcher = undefined;
        entry.watchFailures = (entry.watchFailures ?? 0) + 1;
      },
    );
    if (!entry.folderWatcher) entry.watchFailures = (entry.watchFailures ?? 0) + 1;
  }

  /// The folder is watched, not the file: saving through a rename (as
  /// this app and most editors do) replaces the file a watcher follows.
  /// With a name, only what happens to that name counts. A watcher that
  /// fails is let go, and the next look at every file (checkAll) tries
  /// again.
  private watchFolder(
    folder: string,
    name: string | null,
    onEvent: () => void,
    onFailure: () => void,
  ): FSWatcher | undefined {
    try {
      const watcher = watch(folder, (_event, changed) => {
        const changedName = changed?.toString();
        // On Windows, a folder deleted while watched is told as a change
        // named with the folder's own path, over and over while the watcher
        // is open: the look after it never came, and the process spun (seen
        // in the Windows test machine). It is a change to look at, and the
        // watcher is let go, as one that fails.
        if (changedName && isAbsolute(changedName)) {
          watcher.close();
          onFailure();
          onEvent();
          return;
        }
        if (name && changedName && changedName !== name) return;
        onEvent();
      });
      watcher.on("error", (error) => {
        logFailure("files", "Watching a document's folder", error);
        watcher.close();
        onFailure();
      });
      return watcher;
    } catch (error) {
      // On Linux, most often the system's limit on watches (inotify) being
      // reached: changes made elsewhere stop showing, and this says why.
      logFailure("files", "Watching a document's folder", error);
      return undefined;
    }
  }

  unwatch(filePath: string): void {
    const entry = this.files.get(filePath);
    if (!entry) return;
    entry.folderWatcher?.close();
    entry.trashWatcher?.close();
    clearTimeout(entry.timer);
    this.files.delete(filePath);
  }

  /// Where the file is in the Trash, while it is there.
  trashedPathOf(filePath: string): string | undefined {
    return this.files.get(filePath)?.trashedAt;
  }

  isInTrash(filePath: string): boolean {
    return this.files.get(filePath)?.trashedAt !== undefined;
  }

  /// Looks at the file now and says whether it is in the Trash: before a
  /// write, which would otherwise make the file again where it was.
  /// Only where the file is counts here, not what it holds: reading it
  /// would take the text the write is about to replace for another
  /// program's change.
  /// A file of another program where this one was, while this one is in
  /// the Trash, is not written over; nor is anything, when this one has
  /// just left the Trash for good.
  async isInTrashNow(filePath: string): Promise<boolean> {
    // Opened from inside the Trash: there, though at the path it has, told
    // by the path alone, before the watcher has even asked which file it is.
    if (isInsideTrash(filePath, this.placesOf(filePath)) || this.goneForGood.has(filePath)) return true;
    const entry = this.files.get(filePath);
    if (!entry) return false;
    const identity = await identityOf(filePath);
    const isTheDocumentsFile = !entry.trashedAt || (entry.identity && isSameFile(entry.identity, identity));
    if (identity && isTheDocumentsFile) return false;
    const wasInTrash = entry.trashedAt !== undefined;
    await this.fileIsNotThere(filePath, entry);
    return wasInTrash || this.isInTrash(filePath);
  }

  /// Looks at every file again: what a watcher missed (a folder that can't
  /// be watched, a limit reached) is caught when the window comes forward.
  checkAll(): void {
    for (const [filePath, entry] of this.files) {
      const triesLeft = (entry.watchFailures ?? 0) < 2;
      if (!entry.folderWatcher && !entry.trashedAt && triesLeft && existsSync(dirname(filePath))) {
        this.watchFolderOf(filePath, entry);
      }
      this.scheduleCheck(filePath);
    }
  }

  private scheduleCheck(filePath: string): void {
    const entry = this.files.get(filePath);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => void this.check(filePath), 250);
  }

  private async check(filePath: string): Promise<void> {
    const entry = this.files.get(filePath);
    if (!entry) return;
    let file: FileText;
    try {
      file = await readText(filePath);
    } catch {
      await this.fileIsNotThere(filePath, entry);
      return;
    }
    const identity = await identityOf(filePath);
    if (this.files.get(filePath) !== entry) return;
    if (entry.trashedAt && entry.trashedAt !== filePath) {
      // Another file where this one was, made while it is in the Trash, is
      // no putting back: the document's file is still there, as far as
      // the Trash says, which is asked again (it may have been emptied).
      if (!entry.identity || !identity || !isSameFile(entry.identity, identity)) {
        await this.fileIsNotThere(filePath, entry);
        return;
      }
      entry.trashedAt = undefined;
      entry.trashWatcher?.close();
      entry.trashWatcher = undefined;
      entry.lastWritten = file;
      this.events.putBack(filePath, file);
      return;
    }
    entry.identity = identity ?? entry.identity;
    // The same text in another encoding is news too: written over in UTF-8,
    // a file read-only for its encoding can take edits (ENCODING-01.1).
    const known = entry.lastWritten;
    if (known && file.text === known.text && file.encoding === known.encoding) return;
    entry.lastWritten = file;
    this.events.changed(filePath, file);
  }

  private async fileIsNotThere(filePath: string, entry: WatchedFile): Promise<void> {
    if (!entry.identity) return;
    const found = await findInTrash(entry.identity, this.placesOf(filePath), filePath);
    if (this.files.get(filePath) !== entry) return;
    if (found) {
      if (entry.trashedAt === found.at) return;
      const wasInTrash = entry.trashedAt !== undefined;
      entry.trashedAt = found.at;
      entry.trashWatcher?.close();
      // The Trash folder holding the entry: what leaves it (put back,
      // emptied) is told there, whether the entry is the file or a folder
      // above it.
      entry.trashWatcher = this.watchFolder(
        found.place,
        null,
        () => this.scheduleCheck(filePath),
        () => {
          entry.trashWatcher = undefined;
        },
      );
      if (!wasInTrash) this.events.trashed(filePath);
      return;
    }
    // Not where it was and in no Trash. Out of the Trash that way, it is
    // gone. Never having been there, it may have been renamed in its
    // folder, which the document follows; moved elsewhere or deleted, this
    // edition leaves it as it always did.
    if (entry.trashedAt === undefined) {
      const renamedTo = await findIn(entry.identity, [dirname(filePath)]);
      if (!renamedTo || this.files.get(filePath) !== entry) return;
      const known = entry.lastWritten;
      this.unwatch(filePath);
      // The same file under another name: what it was known to hold goes on.
      this.watch(renamedTo, known);
      this.events.renamed(filePath, renamedTo);
      return;
    }
    this.unwatch(filePath);
    this.goneForGood.add(filePath);
    this.events.goneFromTrash(filePath);
  }
}
