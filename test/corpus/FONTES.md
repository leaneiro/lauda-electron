# Where the corpus comes from

Every input is public domain, under an open license that lets it be kept
here, or written for the corpus. None is a reader's own file. The licenses
the open ones ask to keep are in `licenses/`.

## Real documents

| File | Source | License |
|---|---|---|
| `markdown/alice-in-wonderland.txt` | Lewis Carroll, *Alice's Adventures in Wonderland*, [Project Gutenberg eBook #11](https://www.gutenberg.org/ebooks/11), the plain text file as downloaded on 2026-12-08 (UTF-8, CRLF, 174 KB) | Public domain in the USA, kept whole with the Project Gutenberg License it carries |
| `markdown/tao-te-ching.txt` | Laozi, *道德經*, [Project Gutenberg eBook #7337](https://www.gutenberg.org/ebooks/7337), as downloaded on 2026-12-08 (UTF-8, CRLF) | Public domain in the USA, kept whole with the Project Gutenberg License it carries |
| `markdown/dom-casmurro-chapters-1-to-5.txt` | Machado de Assis, *Dom Casmurro*, [Project Gutenberg eBook #55752](https://www.gutenberg.org/ebooks/55752): the title page and chapters I to V, without Project Gutenberg's header and license (UTF-8, CRLF) | Public domain |
| `markdown/micromark-readme.md` | `readme.md` of [micromark](https://github.com/micromark/micromark) 4.0.2 | MIT, `licenses/micromark-MIT.txt` |
| `markdown/codemirror-view-changelog.md` | `CHANGELOG.md` of [@codemirror/view](https://github.com/codemirror/view) 6.43.12 | MIT, `licenses/codemirror-MIT.txt` |
| `markdown/electron-readme.md` | `README.md` of [electron](https://github.com/electron/electron) 44.4.3 | MIT, `licenses/electron-MIT.txt` |
| `markdown/playwright-readme.md` | `README.md` of [@playwright/test](https://github.com/microsoft/playwright) 1.63.0 | Apache 2.0, `licenses/playwright-Apache-2.0.txt` and `licenses/playwright-NOTICE.txt` |
| `markdown/front-matter.md` | `lib/tools/skills/playwright-trace/SKILL.md` of [playwright-core](https://github.com/microsoft/playwright) 1.63.0, a real document that opens with YAML front matter | Apache 2.0, as above |

## Written for the corpus

The edge cases real documents have, written for these tests and under the
project's license (MIT). The note in Portuguese is made up.

| File | What it is |
|---|---|
| `markdown/empty.md`, `markdown/blank-lines.md` | nothing, and only spaces, tabs and line ends |
| `markdown/emoji-and-names.md` | emoji joined into one (a family, a skin tone, flags, a keycap), a decomposed accent, Cyrillic, Greek, Hebrew and Arabic, Japanese and Chinese, and links to files whose names have spaces, accents and emoji |
| `markdown/raw-html-across-blank-lines.md` | HTML elements with blank lines inside, a comment over several lines, elements left open, a document's script and event handler |
| `markdown/crooked-structure.md` | skipped heading levels, an empty heading, Setext headings, a list number too long to be one, lists that change marker, a table with missing and extra cells, lazy quotes, hard breaks, a footnote and an unknown reference |
| `markdown/ordered-list-from-zero.md` | numbered lists that start at 0 and at 7 |
| `markdown/unclosed-fence.md` | a code fence that never closes |
| `markdown/deep-nesting.md` | 200 nested quotes, a list 60 levels deep, 300 brackets and 500 asterisks on each side |
| `markdown/long-line.md` | one line of 100 000 characters, with no line end |
| `markdown/links-and-paths.md` | relative paths with `..` and spaces, Windows and absolute paths, `javascript:` and other schemes, autolinks, empty destinations |
| `markdown/code-blocks.md` | each language the highlighter knows and one it doesn't, an info string with attributes, tildes, indented and tabbed code, a fence inside a fence |
| `markdown/crlf.md`, `markdown/lone-cr.md` | the same document with Windows line ends and with old Mac ones (a lone carriage return) |
| `encodings/*.md` | the same short note as UTF-8 with a byte order mark, UTF-16 LE and BE with one (what Windows PowerShell 5 and Notepad write), Latin-1, Windows-1252 with curly quotes, a dash, an ellipsis and the euro sign, and UTF-8 with one stray byte |
| `data-folder/*.json` | the files the app keeps in its data folder: `settings.json` as the app writes it, edited by hand (Windows line ends, wrong types, values out of range, an unknown key), empty, cut short, not an object and with a byte order mark. `window-state.json` on a screen to the left and in fractions. `session.json` with Windows and UNC paths, accented and decomposed names, and a selected file that isn't open. `recent-files.json` with repeats, things that aren't paths and more than the menu keeps. The name before the first dot says which file each stands for |
