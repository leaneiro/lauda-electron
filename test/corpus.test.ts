// Real documents, and the edge cases real ones have, through everything that
// reads what the reader writes or keeps: a file's bytes decoded, the
// preview's HTML and the lines it anchors on, the outline, the counts, the
// editor's highlighting, and the files the app keeps between launches. Each
// output is compared with the golden file beside its input; `npx vitest run
// test/corpus.test.ts -u` writes them anew, to be read before they are committed.
// corpus/FONTES.md says where each input comes from.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EditorState } from "@codemirror/state";
import { afterAll, expect, it, vi } from "vitest";
import { fencedBlockRanges, lineHighlights, maxHighlightLength } from "../src/renderer/editor/highlight";
import { characterCount, readingTime, wordCount } from "../src/shared/document";
import { outlineItems, renderWithLines } from "../src/shared/markdown";

// The data folder is a temporary one, as in the store's own tests.
const userData = mkdtempSync(join(tmpdir(), "lauda-corpus-"));
vi.mock("electron", () => ({
  app: { getPath: () => userData, addRecentDocument: () => {}, clearRecentDocuments: () => {} },
}));
afterAll(() => rmSync(userData, { recursive: true, force: true }));

const { decodeText } = await import("../src/main/files");
const { RecentFiles, SettingsStore, readSession, readWindowState } = await import("../src/main/store");

/// Inputs whose output is not yet the right one, a decision still to take or
/// a known bug, by the task that settles it. Their golden waits for it, and
/// meanwhile they only have to go through without an error.
const pending: Record<string, string> = {
  "markdown/front-matter.md": "T3.3, YAML front matter in the outline and the preview",
  "markdown/lone-cr.md": "T3.4, lines ended by a lone carriage return",
  "markdown/ordered-list-from-zero.md": "T3.5, a numbered list that starts at 0",
};

const corpus = join(__dirname, "corpus");
const lineWidth = 20;

/// Characters that don't show, written as their code point, so a golden
/// shows a byte order mark, a NUL or a control character where there is one.
function visible(text: string): string {
  const invisible = (code: number) =>
    (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f) || code === 0xfeff || code === 0xfffd;
  return [...text]
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return invisible(code) ? `<U+${code.toString(16).toUpperCase().padStart(4, "0")}>` : character;
    })
    .join("");
}

function rows(numbers: readonly number[]): string[] {
  const lines: string[] = [];
  for (let start = 0; start < numbers.length; start += lineWidth) {
    lines.push(numbers.slice(start, start + lineWidth).join(" "));
  }
  return lines;
}

/// What the editor highlights, line by line, as `markdownHighlighting` does
/// for the lines in view.
function editorHighlighting(text: string): string[] {
  const doc = EditorState.create({ doc: text }).doc;
  if (doc.length > maxHighlightLength) return [`none: ${doc.length} characters, over ${maxHighlightLength}`];
  const fences = fencedBlockRanges(doc);
  const lines: string[] = [];
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    const runs = lineHighlights(line, fences).map(
      (run) => `${run.from - line.from}-${run.to - line.from} ${run.className}`,
    );
    if (runs.length > 0) lines.push(`${number}: ${runs.join(", ")}`);
  }
  return lines;
}

function readingTimeOf(words: number): string {
  const time = readingTime(words);
  if (time === null) return "none";
  return time.kind === "lessThanOneMinute" ? "less than a minute" : `${time.minutes} min`;
}

/// A document as the app shows it, once read from the disk: rendered and
/// counted by the worker, outlined and highlighted by the window.
function describeDocument(text: string): string {
  const { html, anchorLines, lineCount } = renderWithLines(text);
  const words = wordCount(text);
  return [
    `lines: ${lineCount}`,
    `words: ${words}`,
    `characters: ${characterCount(text)}`,
    `reading time: ${readingTimeOf(words)}`,
    "",
    "== outline (level, 0-based source line, title)",
    ...outlineItems(text).map((item) => `${"#".repeat(item.level)} ${item.line} ${visible(item.title)}`),
    "",
    "== preview anchors (0-based source lines)",
    ...rows(anchorLines),
    "",
    "== editor highlighting (1-based line: columns and classes)",
    ...editorHighlighting(text),
    "",
    "== preview",
    html,
  ].join("\n");
}

/// A document in another encoding: what it goes back to the disk as, the
/// text it is read as, then the document (features/F03, ENCODING-01).
function describeEncoded(bytes: Uint8Array): string {
  const { text, encoding } = decodeText(bytes);
  return [
    "== written back as",
    encoding ?? "nothing, read-only",
    "",
    "== read as",
    visible(text),
    "",
    describeDocument(text),
  ].join("\n");
}

/// A file of the data folder ("settings.bom.json" stands for settings.json),
/// as the main process reads it at launch.
function describeDataFile(name: string, bytes: Uint8Array): string {
  const kind = name.slice(0, name.indexOf("."));
  const path = join(userData, `${kind}.json`);
  writeFileSync(path, bytes);
  try {
    switch (kind) {
      case "settings":
        return JSON.stringify(new SettingsStore().value, null, 2);
      case "window-state":
        return JSON.stringify(readWindowState() ?? null, null, 2);
      case "session":
        return JSON.stringify(readSession(), null, 2);
      case "recent-files":
        return JSON.stringify(new RecentFiles().list, null, 2);
      default:
        throw new Error(`No reader for ${name}`);
    }
  } finally {
    rmSync(path, { force: true });
  }
}

const readers: Record<string, (name: string, bytes: Uint8Array) => string> = {
  markdown: (_name, bytes) => describeDocument(decodeText(bytes).text),
  encodings: (_name, bytes) => describeEncoded(bytes),
  "data-folder": describeDataFile,
};

for (const [folder, read] of Object.entries(readers)) {
  const names = readdirSync(join(corpus, folder))
    .filter((name) => !name.endsWith(".golden"))
    .sort();
  for (const name of names) {
    const input = `${folder}/${name}`;
    const output = () => read(name, readFileSync(join(corpus, input)));
    const waitsOn = pending[input];
    if (waitsOn) {
      it(`${input} goes through without an error`, () => {
        expect(output).not.toThrow();
      });
    }
    (waitsOn ? it.skip : it)(`${input} matches its golden${waitsOn ? `, which waits on ${waitsOn}` : ""}`, async () => {
      await expect(output()).toMatchFileSnapshot(join(corpus, `${input}.golden`));
    });
  }
}

/// Real documents open editable, to be written back as they came (ENCODING-01.1).
it("every Markdown document is read for sure", () => {
  for (const name of readdirSync(join(corpus, "markdown")).filter((file) => !file.endsWith(".golden"))) {
    expect(decodeText(readFileSync(join(corpus, "markdown", name))).encoding, name).toBe("utf-8");
  }
});

it("every pending input is in the corpus", () => {
  for (const input of Object.keys(pending)) expect(readFileSync(join(corpus, input)).length).toBeGreaterThan(0);
});
