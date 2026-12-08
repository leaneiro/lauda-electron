import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";

// An upgrade fixture is what a published version left in its data folder,
// with the documents it had open: e2e/upgrade/<version>/user-data and docs.
// The documents' folder is a temporary one, so the paths in the fixture
// start with a marker that stands for it, and use "/" whatever the system.

/// The files the app keeps between launches (src/main/store.ts). The rest of
/// the data folder is Chromium's, which the app never reads, and the log.
export const keptFiles = ["settings.json", "window-state.json", "session.json", "recent-files.json"];

const documentsMarker = "{{docs}}";
/// The marker and the rest of the path after it, up to the end of the JSON string.
const markedPath = /\{\{docs\}\}((?:\/[^"]*)?)/g;

/// Writes what the app left in `userData`, and the documents, into `out`.
export function keepFixture(userData: string, documents: string, out: string): void {
  const places = [...new Set([documents, realpathSync(documents)])];
  const marked = (value: string): string => {
    const place = places.find((folder) => value === folder || value.startsWith(`${folder}${sep}`));
    return place ? documentsMarker + value.slice(place.length).split(sep).join("/") : value;
  };
  mkdirSync(join(out, "user-data"), { recursive: true });
  for (const name of keptFiles) {
    const path = join(userData, name);
    if (!existsSync(path)) continue;
    const kept: unknown = JSON.parse(readFileSync(path, "utf8"), (_key, value) =>
      typeof value === "string" ? marked(value) : value,
    );
    // As the app writes them (JSONFile in store.ts).
    writeFileSync(join(out, "user-data", name), JSON.stringify(kept, null, 2));
  }
  cpSync(documents, join(out, "docs"), { recursive: true });
}

/// Copies a fixture into `root`, its paths pointing at the documents there,
/// and leaves the rest of each file as the old version wrote it.
export function placeFixture(fixture: string, root: string): { userData: string; documents: string } {
  const userData = join(root, "user-data");
  const documents = join(root, "docs");
  cpSync(join(fixture, "docs"), documents, { recursive: true });
  mkdirSync(userData, { recursive: true });
  for (const name of readdirSync(join(fixture, "user-data"))) {
    const text = readFileSync(join(fixture, "user-data", name), "utf8");
    const placed = text.replace(markedPath, (_match, rest: string) =>
      JSON.stringify(join(documents, ...rest.split("/"))).slice(1, -1),
    );
    writeFileSync(join(userData, name), placed);
  }
  return { userData, documents };
}
