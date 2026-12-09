import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const { decodeText, encodeText, isTextEncoding, readText, writeAtomically } = await import("../../src/main/files");

const byteOrderMark = String.fromCharCode(0xfeff);
const replacementCharacter = String.fromCharCode(0xfffd);

/// The same note in each encoding (corpus/encodings), as the reader sees it.
const corpus = join(__dirname, "..", "corpus", "encodings");
const bytesOf = (name: string) => new Uint8Array(readFileSync(join(corpus, name)));
const note =
  "# Notas da reunião\n\nPróximos passos: revisão às 14h, café depois.\n\n- Conferir o orçamento\n- Mandar a ata\n";

/// As Notepad's "UTF-16 LE" and PowerShell 5's Out-File write it.
function utf16LittleEndian(value: string): Uint8Array {
  return new Uint8Array([0xff, 0xfe, ...Buffer.from(value, "utf16le")]);
}

function utf16BigEndian(value: string): Uint8Array {
  return new Uint8Array([0xfe, 0xff, ...Buffer.from(value, "utf16le").swap16()]);
}

function utf32(value: string, littleEndian: boolean): Uint8Array {
  const codes = [0xfeff, ...[...value].map((character) => character.codePointAt(0) ?? 0)];
  const view = new DataView(new ArrayBuffer(codes.length * 4));
  for (const [index, code] of codes.entries()) view.setUint32(index * 4, code, littleEndian);
  return new Uint8Array(view.buffer);
}

describe("ENCODING-01.1 a file the app reads for sure", () => {
  it.each([
    ["utf-16le-bom.md", "utf-16le"],
    ["utf-16be-bom.md", "utf-16be"],
    ["utf-8-bom.md", "utf-8-bom"],
  ])("%s is read by its byte order mark, which the text leaves out", (name, encoding) => {
    expect(decodeText(bytesOf(name))).toEqual({ text: note, encoding });
  });

  it("UTF-8 with no byte order mark and no zero byte is read as UTF-8", () => {
    expect(decodeText(new Uint8Array(Buffer.from(note)))).toEqual({ text: note, encoding: "utf-8" });
  });

  it("an empty file is read as UTF-8", () => {
    expect(decodeText(new Uint8Array())).toEqual({ text: "", encoding: "utf-8" });
  });

  /// A second mark is a character of the text, kept, so the file goes back
  /// as it came.
  it("keeps a character after the byte order mark that looks like one", () => {
    const twice = utf16LittleEndian(`${byteOrderMark}a`);
    expect(decodeText(twice)).toEqual({ text: `${byteOrderMark}a`, encoding: "utf-16le" });
  });
});

describe("ENCODING-01.2 a file read for sure goes back as it came", () => {
  it.each(["utf-16le-bom.md", "utf-16be-bom.md", "utf-8-bom.md"])("%s, byte for byte", (name) => {
    const { text, encoding } = decodeText(bytesOf(name));
    expect(encoding).not.toBeNull();
    if (encoding) expect(new Uint8Array(encodeText(text, encoding))).toEqual(bytesOf(name));
  });

  it("an edit keeps the encoding and its byte order mark", () => {
    const edited = note.replace("reunião", "reunião x");
    expect(new Uint8Array(encodeText(edited, "utf-16le"))).toEqual(utf16LittleEndian(edited));
    expect(new Uint8Array(encodeText(edited, "utf-16be"))).toEqual(utf16BigEndian(edited));
    expect([...encodeText(edited, "utf-8-bom")]).toEqual([0xef, 0xbb, 0xbf, ...Buffer.from(edited)]);
    expect([...encodeText(edited, "utf-8")]).toEqual([...Buffer.from(edited)]);
  });

  it("through the file, the text read back is the text written", async () => {
    const folder = mkdtempSync(join(tmpdir(), "lauda-encodings-"));
    const file = join(folder, "notas.md");
    for (const encoding of ["utf-8", "utf-8-bom", "utf-16le", "utf-16be"] as const) {
      await writeAtomically(file, encodeText(note, encoding));
      expect(await readText(file)).toEqual({ text: note, encoding });
    }
    rmSync(folder, { recursive: true, force: true });
  });

  /// A type is no check at run time: what the window sends is checked.
  it("knows the encodings it writes from anything else", () => {
    for (const encoding of ["utf-8", "utf-8-bom", "utf-16le", "utf-16be"]) expect(isTextEncoding(encoding)).toBe(true);
    for (const other of ["latin1", "utf-32le", null, undefined, 8, {}]) expect(isTextEncoding(other)).toBe(false);
    expect(() => encodeText(note, "latin1" as never)).toThrow();
  });
});

describe("ENCODING-01.3 a file the app isn't sure how to read has no encoding to go back in", () => {
  it.each(["windows-1252.md", "latin-1.md", "utf-8-bad-byte.md"])("%s", (name) => {
    expect(decodeText(bytesOf(name)).encoding).toBeNull();
  });

  it("zero bytes with no byte order mark: UTF-16 without one, or a binary, read as Windows-1252", () => {
    expect(decodeText(new Uint8Array(Buffer.from("# A", "utf16le")))).toEqual({
      text: `#${replacementCharacter} ${replacementCharacter}A${replacementCharacter}`,
      encoding: null,
    });
    expect(decodeText(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x1a]))).toEqual({
      text: `‰PNG${replacementCharacter}\x1a`,
      encoding: null,
    });
  });

  it("a zero byte, which is no text, shows as the replacement character", () => {
    expect(decodeText(new Uint8Array([0x23, 0x00, 0xe3, 0x00])).text).toBe(
      `#${replacementCharacter}ã${replacementCharacter}`,
    );
  });

  /// FF FE 00 00 is UTF-32's little-endian mark, not UTF-16's followed by a NUL.
  it("UTF-32 with its byte order mark, either way round, is read as UTF-32", () => {
    expect(decodeText(utf32("# Notas da reunião 😀", true))).toEqual({ text: "# Notas da reunião 😀", encoding: null });
    expect(decodeText(utf32("# Notas da reunião 😀", false))).toEqual({
      text: "# Notas da reunião 😀",
      encoding: null,
    });
  });

  it("UTF-32 without one has zero bytes, and is read as Windows-1252", () => {
    const withoutMark = utf32("ab", true).subarray(4);
    expect(decodeText(withoutMark)).toEqual({
      text: `a${replacementCharacter.repeat(3)}b${replacementCharacter.repeat(3)}`,
      encoding: null,
    });
  });

  it("UTF-16 whose bytes aren't all UTF-16 after its byte order mark", () => {
    const oddEnd = new Uint8Array([...utf16LittleEndian("ab"), 0x63]);
    expect(decodeText(oddEnd)).toEqual({ text: `ab${replacementCharacter}`, encoding: null });
  });
});

describe("ENCODING-01.8 Windows-1252 and Latin-1 are read as Windows-1252", () => {
  it("windows-1252.md, with its curly quotes, dashes, ellipsis and euro sign", () => {
    expect(decodeText(bytesOf("windows-1252.md")).text).toBe(
      "# Notas da reunião\n\n“Próximos passos” – revisão às 14h… café depois, € 20.\n\n- Conferir o orçamento — já\n- Mandar a ‘ata’\n",
    );
  });

  it("latin-1.md, whose accents Windows-1252 shares", () => {
    expect(decodeText(bytesOf("latin-1.md")).text).toBe(note);
  });
});

describe("ENCODING-01.9 UTF-8 with bytes that aren't is read as UTF-8", () => {
  it("utf-8-bad-byte.md, with only the stray byte replaced", () => {
    expect(decodeText(bytesOf("utf-8-bad-byte.md")).text).toBe(note.replace("café", `café${replacementCharacter}`));
  });

  /// With no character of more than one byte, nothing says it is UTF-8.
  it("unless no character in it takes more than one byte", () => {
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toEqual({ text: "café", encoding: null });
  });

  it("with its byte order mark too", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0xff]))).toEqual({
      text: `a${replacementCharacter}`,
      encoding: null,
    });
  });
});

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
