import { dressPage, WindowContext } from "./context";
import { followTheme } from "./theme";
import { TitleBar } from "./titlebar";
import { Workspace } from "./workspace";

async function start(): Promise<void> {
  const lauda = window.lauda;
  const state = await lauda.invoke("app:init");
  const context = WindowContext.of(lauda, state);
  dressPage(context);
  followTheme();
  document.documentElement.style.setProperty("--window-controls-room", `${state.windowControlsWidth}px`);

  const workspace = new Workspace(context, document.getElementById("documents") as HTMLElement, state.settings);
  new TitleBar(context, document.getElementById("titlebar") as HTMLElement, workspace);

  lauda.on("workspace:open", (request) => workspace.open(request));
  lauda.on("workspace:select", ({ filePath }) => workspace.selectFile(filePath));
  lauda.on("menu:command", (command) => void workspace.perform(command));
  lauda.on("settings:changed", (settings) => workspace.applySettings(settings));
  lauda.on(
    "doc:changed-on-disk",
    ({ filePath, text, encoding }) => void workspace.fileChangedOnDisk(filePath, { text, encoding }),
  );
  lauda.on("doc:trashed", ({ filePath }) => workspace.fileTrashed(filePath));
  lauda.on("doc:put-back", ({ filePath, text, encoding }) => void workspace.filePutBack(filePath, { text, encoding }));
  lauda.on("doc:gone-from-trash", ({ filePath }) => void workspace.fileGoneFromTrash(filePath));
  lauda.on("doc:renamed", ({ from, to }) => workspace.fileRenamed(from, to));
  lauda.on("workspace:close-everything", async () => {
    const ok = await workspace.closeEverything();
    await lauda.invoke("window:closed-everything", ok);
  });
  lauda.on("window:state", ({ isFullScreen, isFocused }) => {
    document.body.classList.toggle("fullscreen", isFullScreen);
    if (!isFocused) workspace.flushAutosaves();
  });
  // Leaving the window writes every document, as macOS autosaves when an
  // app loses focus.
  window.addEventListener("blur", () => workspace.flushAutosaves());

  // Files dropped anywhere but on the editor open as tabs.
  document.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  document.addEventListener("drop", (event) => {
    event.preventDefault();
    const paths = Array.from(event.dataTransfer?.files ?? [])
      .map((file) => lauda.pathForFile(file))
      .filter(Boolean);
    if (paths.length > 0) void lauda.invoke("app:open-files", paths);
  });

  // Last, once every listener is in place: the main process holds the files
  // of the launch until the page says so, since an event that reaches it
  // before its listener is lost.
  void lauda.invoke("window:listening");
}

void start();
