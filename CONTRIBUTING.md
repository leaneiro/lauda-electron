# Contributing to Lauda for Windows and Linux

This is the Electron edition of Lauda. The native macOS app is the
reference: features, wording and behaviour come from it, and this edition
follows. See the README for what it does and how to build it.

## Before a commit

```bash
npm run check   # typecheck every part, lint (a warning fails it), unit tests
npm run e2e     # the end-to-end tests, which open the app's window
```

A change made for speed comes with numbers: `npm run measure` prints what
typing costs the window in a small and a 100 KB document, to run before
and after.

`npm run format` formats the code and sorts imports (Biome). Commit
messages follow [Conventional Commits](https://www.conventionalcommits.org/),
for example `fix(preview): …` or `feat(editor): …`.

## Where code goes

- **`src/shared`** holds the rules: the Markdown renderer, the editing
  rules, counts, settings, strings, the IPC contract. It is plain
  TypeScript with neither the DOM nor Node, and its tsconfig proves it:
  anything reaching for either fails to compile there. A rule that decides
  something goes here, with its tests, and the window or the main process
  only carries it out.
- **`src/main`** is the main process (Node and Electron): the windows,
  menus, dialogs, files and the Trash, export, what the app keeps between
  launches (`store.ts`), the log, and the answers to the window's requests
  (`requests/`). No DOM.
- **`src/preload`** is the bridge between window and main process: named
  requests and events, and the path of a dropped file. Nothing else.
- **`src/renderer`** is the window and the Settings window (DOM, no
  Node): the title bar and tabs, the editor (`editor/`, which wraps
  CodeMirror), the preview's host, find, the status bar. It reaches files
  only by asking the main process.
- **`src/worker`** is the worker that renders and counts documents off the
  window's thread, with the rules of `src/shared`.
- **`src/preview`** is the script inside the preview's page.
- **`test/`** holds the unit tests, in folders named after the part they
  test, and **`e2e/`** the end-to-end tests, which drive the built app.
- Each folder of `src` has a tsconfig with the libraries of the place it
  runs. Rules ported from the native app say which Swift file they come
  from, and their tests keep the native tests' cases and expected values.

### Boundaries

Each sentence is a rule in `.dependency-cruiser.cjs`, and
`npx depcruise --config .dependency-cruiser.cjs src e2e` checks them all.

- `src/shared` imports only from `src/shared`, the string catalogs in
  `resources/locales` and the Markdown parser's packages: no Node module,
  no Electron, no other part of the app.
- `src/main` imports nothing from `src/renderer`, `src/preload`,
  `src/preview` or `src/worker`: what the processes share lives in
  `src/shared`.
- `src/preload` imports only from `src/preload`, `src/shared` and
  `electron`.
- `src/renderer` imports only from `src/renderer`, `src/shared`,
  CodeMirror and the bridge's type in `src/preload/bridge.ts`: no
  Electron, no Node module, nothing of the main process, the worker or
  the preview.
- The window imports the bridge as a type only: the bridge itself comes in
  the `WindowContext`, never from a module.
- `src/worker` imports only from `src/worker` and `src/shared`, and
  `src/preview` only from `src/preview` and `src/shared`.
- Only `src/renderer/editor` imports CodeMirror: the rest of the window
  works through its `Editor`.
- Only `src/shared/markdown/parser.ts` imports micromark and
  from-markdown (see "Staying in step with the native app"): the rest of
  the app reads Markdown through `parseDocument`.
- Only `src/shared/i18n.ts` imports the string catalogs.
- Nothing in `src` imports from `test` or `e2e`, and `e2e` imports nothing
  from `src`: it runs the built app and reaches it through its windows and
  menus.

### One way to do each thing

- **Settings**: `SettingsStore` in `src/main/store.ts`, read through
  `sanitizeSettings` (`src/shared/settings.ts`), so a value missing, of
  the wrong type or out of range falls back to its default. The window
  changes them with `settings:set` and hears `settings:changed`. The rest
  the app keeps between launches (where the window was, the open tabs,
  the recent files) is a `JSONFile` in the same data folder, read as
  defensively, a byte order mark another program left included.
- **Window and main process**: a request or an event in
  `src/shared/ipc.ts`, answered through `handle` in
  `src/main/requests/handle.ts`, which refuses any page but the app's
  own. See "The bridge and the files".
- **Window, worker and preview**: the messages of `worker-protocol.ts` and
  `preview-protocol.ts`.
- **Files**: read with `readText` and written with `writeAtomically`, both
  in `src/main/files.ts`, for documents and exports alike. A document goes
  back in the encoding `readText` found it in (`encodeText`): UTF-8, with
  or without a byte order mark, or UTF-16 with one. A file the app isn't
  sure how to read has no encoding, and is shown read-only and never
  written.
- **Errors**: the reader sees a message box from `src/main/dialogs.ts`
  (`showError`, `showWarning`), which the window asks for with
  `doc:show-error`. The log gets one line from `logFailure`
  (`src/main/log.ts`), with the error's code or kind and never a path or
  a document's text.
- **State**: the window's documents and tabs live in `Workspace`
  (`src/renderer/workspace.ts`), each document in `LaudaDocument`
  (`src/renderer/document.ts`). The main process keeps only what it needs
  to answer: the files it handed out, the watchers, the recent files.
- **Interface text**: `Strings.t` from `src/shared/i18n.ts`, keyed by the
  native app's English. The catalogs are the native app's (see "Staying in
  step with the native app"), and this edition's own keys live in
  `resources/locales/app.json`.
- **Network**: none of the app's own. Links open in the browser, with the
  schemes in `content-policy.ts`.

### Avoided on purpose

- Node in the window: the pages run sandboxed, and the window reaches a
  file only by asking about one the main process handed it (see "The
  bridge and the files").
- A script of the document's own in the preview (see "The preview").
- Wayland on Linux (see "Platform traps").
- Updating the parser's packages in passing: they are pinned (see
  "Staying in step with the native app").
- A file's name or a document's text in the log (`describeFailure` in
  `src/main/log-line.ts`).

## The bridge and the files

- The window reaches the main process only through the requests and
  events declared in `src/shared/ipc.ts`, typed on both sides. The
  preview's page and the worker speak through `preview-protocol.ts` and
  `worker-protocol.ts` the same way.
- An event that reaches the window before its page listens for it is
  lost. So the main process holds what it has for a new page (the files of
  a launch, the welcome guide) until the page says it listens
  (`window:listening`), the last thing the page does as it starts.
- The window's parts get the bridge, the strings and the platform from
  the `WindowContext` handed to their constructors, never from a module,
  so a test can build one with a context of its own (see
  `test/renderer/fakeContext.ts`).
- The main process answers requests from the app's own pages only, and
  file requests only about files it handed the window: opened, saved as,
  renamed or moved (`GrantedFiles`). A new request that takes a path
  checks it the same way.
- A document's text travels with the encoding it goes back in
  (`FileText`): from the main process when the file opens, when another
  program changes it and when it comes back from the Trash, and to it with
  each `doc:write`, which checks it is one the app writes. The window's
  document says which encoding each write is in, and the watcher keeps the
  last it saw only to tell a change of encoding alone. With none, the
  window locks the document as it does one in the Trash.
- The main process follows each open document's file (`DocumentWatcher`
  in `files.ts`): another program's change, a rename in its folder, and
  the way to the Trash and back, told by which file it is (`trash.ts`),
  not by its name, since Windows renames what it bins. `doc:write` asks
  where the file is before writing, so nothing is written into the
  Trash, and an autosave never makes the file again where it was.

## The preview

The preview is a sandboxed frame of its own origin, served by the
`lauda-doc` scheme, which serves images from the document's folder and
nothing else. Its page allows no script but the app's own, so a
document's raw HTML can't run any. Links leave the app only with the
schemes in `content-policy.ts`.

## Tests

Unit tests (Vitest) cover the rules in `src/shared`, the window's logic
(documents, the search, the counts) with fakes of what it talks to, and
the parts of the main process that touch the disk, against temporary
folders they remove.
`test/corpus.test.ts` runs real documents, and the edge cases real ones
have, through everything that reads them: the decoding, the renderer, the
outline, the counts, the editor's highlighting and the data folder's
files. It compares each output with the golden file beside its input in
`test/corpus/`, and `npx vitest run test/corpus.test.ts -u` writes them
anew, to be read before they are committed. A bug that came from a real
file adds the file there first. `test/corpus/FONTES.md` says where each
input comes from.
`e2e/upgrade.spec.ts` opens what each published version left in its data
folder (`e2e/upgrade/<version>/`, with a `state.md` of what the reader
sees) and checks the app shows the same state. A new version reads the
old files as they are, or moves them over with the same result. When a
version is published, `e2e/upgrade.capture.ts` keeps its state: it runs
on that version's build, as the file says.
The end-to-end tests (Playwright) run the app with a data folder of its
own, so nothing of the reader's is touched, and a folder that stands for
the Trash (`LAUDA_TRASH`), so the real one never is. A test never writes
outside the folders it made.
They run out of sight (`LAUDA_OFFSCREEN`, which `e2e/launch.ts` sets):
the windows are wholly see-through, out of the Dock, let the pointer
through and never take the keyboard, so a run can go on while the reader
works. On macOS they also go off the screens, and the test of where a
window opens is left out there (macOS places it itself). That is measured
on macOS; on Linux a window can't be made see-through and shows (made
so, it stopped drawing, and the page had a frame a second).
`LAUDA_ONSCREEN=1 npm run e2e` shows them anywhere, to watch a run.

What Playwright and Electron don't do, and what the tests do instead:

- Keys typed through the page reach neither the system's menus nor the
  main process's `before-input-event`. A test clicks a menu item through
  `clickMenu` (`e2e/launch.ts`) and emits `before-input-event` on the
  window's `webContents` itself (see the Ctrl+Tab test). Items with a
  `role`, like Paste, act on the focused window, which a test's may not
  be: call `webContents.paste()` instead.
- `launch` passes `colorScheme: null`, or Playwright forces the light
  appearance on the app.
- Hovering the divider's handle at its middle never completes: the chain
  comes up under the pointer and takes it. Hover away from the middle, as
  the chain tests do.
- A hidden preview frame (`display: none`) loses its scroll position with
  no event, and back in view its first event is a scroll at the top.
  `DocumentView.setVisible` puts it back where it was.
- The main process's clipboard is asynchronous: `readText`, `read` and
  `write` return promises, and an image goes in as a `ClipboardItem`.
- Word counts are the native app's. Chromium's ICU splits a word like
  "example.com" at the full stop, where macOS keeps it whole, and
  `wordCount` joins the pieces again.

## Platform traps

- **Linux runs under X11.** On Wayland a window can't be kept above
  another (Settings fell behind the document window, whatever its
  `parent`), nor moved or resized once it is made. The switch has to be
  on the command line itself: `app.commandLine.appendSwitch` comes too
  late, and Electron no longer reads `ELECTRON_OZONE_PLATFORM_HINT`.
  `build.linux.executableArgs` in `package.json` puts
  `--ozone-platform=x11` in the `.desktop` launcher's `Exec` line, so it
  only applies from there: the AppImage file run directly, or `lauda`
  typed in a terminal, still runs on Wayland.
- A `<select>` whose menu stays open only while the button is held means
  the app is running on Wayland.
- GTK's message dialog centres a one-line detail but sets a wrapped one
  flush left under the centred message: keep a dialog's detail to one
  short line.
- GTK can't read a file inside the app's archive, and its save panel adds
  no extension: see `appIconFile` in `src/main/windows.ts` and
  `pathWithExtension` in `src/main/document-files.ts`.
- The Ubuntu fonts draw arrows tiny, so the system font stacks put the
  "Lauda Arrows" faces (DejaVu's arrows only) first: see `cssFontFamily`
  in `src/shared/settings.ts`.

## Staying in step with the native app

`npm run sync-native` copies the preview stylesheet, the wordmark font,
the welcome guides, the icon's drawing and the string catalog from the
native repository. Those files are the native app's: change them there.
`npm run icons` draws the icons from the drawing, the native app's too
(see the README). The
parser, `parser.ts`, does what a few of from-markdown's handlers do and
reads that library's internal state, so micromark, from-markdown and the
GFM extensions are pinned to exact versions; updating them is a step
taken on purpose, with the cmark compatibility tests.
