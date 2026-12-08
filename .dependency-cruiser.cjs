// The boundaries of CONTRIBUTING.md, "Boundaries": one rule per sentence
// there, with the sentence as its comment. The whole code:
//   npx depcruise --config .dependency-cruiser.cjs src e2e

module.exports = {
  forbidden: [
    {
      name: "shared-is-plain-typescript",
      severity: "error",
      comment:
        "src/shared imports only from src/shared, the string catalogs in resources/locales and the Markdown parser's packages: no Node module, no Electron, no other part of the app.",
      from: { path: "^src/shared/" },
      to: {
        pathNot: [
          "^src/shared/",
          "^resources/locales/",
          "^node_modules/(micromark-extension-gfm|mdast-util-from-markdown|mdast-util-gfm|@types/mdast)/",
        ],
      },
    },
    {
      name: "main-apart-from-the-pages",
      severity: "error",
      comment:
        "src/main imports nothing from src/renderer, src/preload, src/preview or src/worker: what the processes share lives in src/shared.",
      from: { path: "^src/main/" },
      to: { path: "^src/(renderer|preload|preview|worker)/" },
    },
    {
      name: "preload-is-only-the-bridge",
      severity: "error",
      comment: "src/preload imports only from src/preload, src/shared and electron.",
      from: { path: "^src/preload/" },
      to: { pathNot: ["^src/(preload|shared)/", "^node_modules/electron/"] },
    },
    {
      name: "renderer-without-node",
      severity: "error",
      comment:
        "src/renderer imports only from src/renderer, src/shared, CodeMirror and the bridge's type in src/preload/bridge.ts: no Electron, no Node module, nothing of the main process, the worker or the preview.",
      from: { path: "^src/renderer/" },
      to: { pathNot: ["^src/(renderer|shared)/", "^src/preload/bridge\\.ts$", "^node_modules/@codemirror/"] },
    },
    {
      name: "renderer-takes-the-bridge-as-a-type",
      severity: "error",
      comment:
        "The window imports the bridge as a type only: the bridge itself comes in the WindowContext, never from a module.",
      from: { path: "^src/renderer/" },
      to: { path: "^src/preload/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "worker-imports-only-shared",
      severity: "error",
      comment: "src/worker imports only from src/worker and src/shared.",
      from: { path: "^src/worker/" },
      to: { pathNot: "^src/(worker|shared)/" },
    },
    {
      name: "preview-imports-only-shared",
      severity: "error",
      comment: "src/preview imports only from src/preview and src/shared.",
      from: { path: "^src/preview/" },
      to: { pathNot: "^src/(preview|shared)/" },
    },
    {
      name: "codemirror-stays-in-the-editor",
      severity: "error",
      comment: "Only src/renderer/editor imports CodeMirror: the rest of the window works through its Editor.",
      from: { path: "^src/", pathNot: "^src/renderer/editor/" },
      to: { path: "^node_modules/@codemirror/" },
    },
    {
      name: "one-markdown-parser",
      severity: "error",
      comment:
        "Only src/shared/markdown/parser.ts imports micromark and from-markdown: the rest of the app reads Markdown through parseDocument.",
      from: { path: "^src/", pathNot: "^src/shared/markdown/parser\\.ts$" },
      to: { path: "^node_modules/(micromark|mdast-util-)" },
    },
    {
      name: "strings-through-i18n",
      severity: "error",
      comment: "Only src/shared/i18n.ts imports the string catalogs in resources/locales.",
      from: { path: "^src/", pathNot: "^src/shared/i18n\\.ts$" },
      to: { path: "^resources/locales/" },
    },
    {
      name: "app-apart-from-tests",
      severity: "error",
      comment: "Nothing in src imports from test or e2e.",
      from: { path: "^src/" },
      to: { path: "^(test|e2e)/" },
    },
    {
      name: "e2e-drives-the-built-app",
      severity: "error",
      comment: "e2e imports nothing from src: it runs the built app and reaches it through its windows and menus.",
      from: { path: "^e2e/" },
      to: { path: "^src/" },
    },
  ],
  options: {
    doNotFollow: { path: "^node_modules/" },
    // TypeScript 7 has no compiler API for dependency-cruiser to read
    // TypeScript with, so swc reads it.
    parser: "swc",
    // A type crosses a boundary as much as a value does.
    tsPreCompilationDeps: true,
  },
};
