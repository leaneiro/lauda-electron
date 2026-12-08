# What 1.0.0 leaves on the disk

The upgrade test's fixture for 1.0.0 (`e2e/upgrade.spec.ts`). The app made
it itself: the build of tag `v1.0.0` (commit `315e9a8`), used out of
sight by `e2e/upgrade.capture.ts` on 2026-12-08, on macOS, with a data
folder and documents of its own in a temporary folder. Nothing of a reader's is here:
the documents were made up for it.

## What is here

| File | Where the app keeps it | What it holds |
|---|---|---|
| `user-data/settings.json` | the data folder | every preference off its default, and what the app remembers: preview only, the widest text, the divider at 36% |
| `user-data/session.json` | the data folder | the three tabs left open and the one in front |
| `user-data/recent-files.json` | the data folder | Open Recent: the four files, the last opened first |
| `user-data/window-state.json` | the data folder | the window's place and size |
| `docs/` | wherever the reader keeps them | the documents the session and Open Recent name |

`{{docs}}` stands for the documents' folder, with `/` between the names
whatever the system: the test puts its own folder in its place
(`placeFixture` in `e2e/upgrade-fixture.ts`). The rest of each file is as
1.0.0 wrote it.

Left out on purpose: the rest of the data folder, which is Chromium's and
which the app never reads, and the log.

## What the reader sees on opening it

- Three tabs, in this order: `chapter-1.md`, `README.md` (from `notes/`) and
  `README.md` (from `work/`). The second is in front, and its preview shows
  "Notes". The draft is not open, and no welcome guide comes up.
- The dark appearance.
- The editor in Courier New at 17 points, the preview in the system's serif
  at 19 points with a line height of 1.8.
- Strict line breaks: in `notes/README.md`, "Line one" and "Line two" are
  one paragraph with no break between them.
- Preview only, with the text at its widest (Wide, 90 rem).
- The divider at 36% of the window in Editor and Preview.
- The window 900 by 620, not maximized. Its place is not part of the
  check: the capture ran out of sight, so the window was all but off the
  screens (x −860), and the next launch opens it where it can be reached.
- Open Recent: `…/work/README.md`, `…/notes/README.md`, `chapter-1.md` and
  `draft.md`, then Clear Menu.
