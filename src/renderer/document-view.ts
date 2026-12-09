import { boldMarker, italicMarker, strikethroughMarker, underlineTags } from "../shared/editing";
import type { FileText, MenuCommand } from "../shared/ipc";
import { clampSplit, isSmoothModeChange, modeChangeMs } from "../shared/layout";
import { movesEditor, movesPreview } from "../shared/scroll-link";
import { cssEditorFontFamily, cssFontFamily, type Settings, type ViewMode } from "../shared/settings";
import type { WindowContext } from "./context";
import type { LaudaDocument } from "./document";
import { element, lightGlass } from "./dom";
import { Editor } from "./editor/editor";
import { FindSession } from "./find";
import { FindBar } from "./find-bar";
import { chainIcon, icons } from "./icons";
import { PreviewPane } from "./preview/preview-pane";
import { farFromTheEnd, type ScrollSync } from "./scroll-sync";
import { StatusBar } from "./status-bar";
import type { Workspace } from "./workspace";

/// The menu commands the panes carry out: find, and the formatting the
/// editor applies.
export type PaneCommand = Extract<
  MenuCommand,
  {
    name:
      | "find"
      | "find-next"
      | "find-previous"
      | "find-replace"
      | "bold"
      | "italic"
      | "underline"
      | "strikethrough"
      | "link";
  }
>;

/// One document's part of the window: its editor and preview side by side,
/// the find bar over them and the status bar under them. Each open document
/// has its own, so what a pane holds (the scroll position, the caret, undo,
/// a search) stays with its document while another tab is in front.
export class DocumentView {
  readonly element = document.createElement("section");
  private readonly panes = document.createElement("div");
  private readonly editorPane = document.createElement("div");
  private readonly divider = document.createElement("div");
  /// The chain in the middle of the divider: closed while the panes scroll
  /// together, open while each scrolls on its own.
  private readonly chain = element("button", "chain-button glass");
  private readonly previewPane = document.createElement("div");
  private readonly editor: Editor;
  private readonly preview: PreviewPane;
  private readonly find: FindSession;
  private readonly findBar: FindBar;
  private readonly status: StatusBar;
  private mode: ViewMode;
  private awayTimer: number | undefined;
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribe: () => void;
  /// Over the panes while the document's file is in the Trash.
  private readonly trashNotice: HTMLElement;
  /// Over the panes while the app isn't sure how the file was written
  /// (features/F03, ENCODING-01.3): the Trash's, with other words and no
  /// button.
  private readonly encodingNotice: HTMLElement;
  /// The notice showing, if any. While there is one the text takes no edits.
  private notice: HTMLElement | null = null;

  constructor(
    private readonly context: WindowContext,
    readonly document: LaudaDocument,
    private readonly workspace: Workspace,
  ) {
    this.mode = workspace.viewMode;
    this.element.className = "document";
    this.element.hidden = true;
    this.panes.className = "panes";
    this.panes.dataset.mode = this.mode;
    this.editorPane.className = "pane editor-pane";
    this.divider.className = "pane divider";
    this.previewPane.className = "pane preview-pane";
    const handle = window.document.createElement("div");
    handle.className = "divider-handle";
    this.chain.type = "button";
    this.chain.innerHTML = chainIcon(`chain-${document.id}`);
    // A press leaves the keyboard where it is, with the editor; natively
    // the text view keeps it too.
    this.chain.addEventListener("pointerdown", (event) => event.preventDefault());
    this.chain.addEventListener("click", () => this.setScrollsLinked(!document.scrollsLinked));
    this.divider.append(handle, this.chain);
    lightGlass(this.divider);
    this.panes.append(this.editorPane, this.divider, this.previewPane);
    this.trashNotice = this.makeTrashNotice();
    this.encodingNotice = this.makeNotice(
      "encoding-notice",
      icons.lock,
      context.t("This file opens read-only"),
      context.t("Lauda isn't sure of the text encoding. Duplicate the file to edit a copy."),
    );
    this.element.append(this.panes);

    this.editor = new Editor(context, this.editorPane, document, {
      publishScroll: (sync) => this.publishScroll(sync),
      sharedPosition: () => document.scrollSync,
      scrollableChanged: (scrollable) => {
        document.editorScrollable = scrollable;
        this.showChain();
      },
    });
    this.preview = new PreviewPane(context, this.previewPane, document, {
      publishScroll: (sync) => this.publishScroll(sync),
      scrollableChanged: (scrollable) => {
        document.previewScrollable = scrollable;
        this.showChain();
      },
    });
    this.showChain();
    this.find = new FindSession(this.editor, this.preview, () => this.mode);
    this.findBar = new FindBar(context, this.panes, this.find, this.editor, () => this.mode);
    this.status = new StatusBar(context, document);
    this.element.append(this.status.element);

    this.applySettings(workspace.settings, true);
    this.setViewMode(this.mode, false);
    this.watchDivider(handle);
    this.resizeObserver = new ResizeObserver(() => this.layOut());
    this.resizeObserver.observe(this.panes);
    this.unsubscribe = document.onChange(() => {
      this.preview.setMarkdown(document.text, workspace.settings.strictLineBreaks);
      this.followNotice();
    });
    this.preview.setMarkdown(document.text, workspace.settings.strictLineBreaks);
    // A file the app isn't sure how to read is read-only from the start.
    this.followNotice();
  }

  setVisible(visible: boolean): void {
    const wasHidden = this.element.hidden;
    this.element.hidden = !visible;
    if (!visible) return;
    this.editor.restoreScroll();
    // A hidden frame loses its scroll, and back in view it scrolls from the
    // top, which the preview took for the reader's place: in preview only, a
    // tab came back at the top. It goes back to the place it kept instead.
    if (wasHidden) this.preview.realign();
  }

  /// Gives the keyboard to the pane that types or scrolls in this mode;
  /// to none while a notice is over them.
  focus(): void {
    if (this.notice) return;
    if (this.mode === "previewOnly") this.preview.focus();
    else this.editor.focus();
  }

  // MARK: - Panes

  setViewMode(mode: ViewMode, animated: boolean): void {
    const previous = this.mode;
    this.mode = mode;
    const textBytes = new TextEncoder().encode(this.document.text).length;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animates = animated && !reduceMotion && previous !== mode && isSmoothModeChange(previous, mode, textBytes);
    this.panes.classList.toggle("no-animation", !animates);
    // Both panes are on screen while one slides in or out. The one left
    // outside stays drawn there, clipped, and takes no clicks or focus
    // (inert). It used to be hidden, and on Windows (a VM without a GPU)
    // the change from editor only to both panes came at once, with no
    // slide. Likely cause, not measured: hidden, the preview's page stops
    // drawing, and has to draw anew on its way back.
    this.editorPane.inert = false;
    this.previewPane.inert = false;
    this.panes.dataset.mode = mode;
    window.clearTimeout(this.awayTimer);
    const settle = () => {
      const locked = this.notice !== null;
      this.editorPane.inert = mode === "previewOnly" || locked;
      this.previewPane.inert = mode === "editorOnly" || locked;
      // Out of view at the window's edge, the divider would still take the
      // pointer and the keyboard, its chain with it.
      this.divider.inert = mode !== "split" || locked;
      this.editor.restoreScroll();
      this.preview.realign();
    };
    // A frame's margin past the animation, so the panes have arrived.
    if (animates) this.awayTimer = window.setTimeout(settle, modeChangeMs + 20);
    else settle();
    this.preview.setContentWidth(this.workspace.previewWidth.rem);
    this.find.modeChanged();
  }

  setSplit(fraction: number): void {
    this.layOut(fraction);
  }

  private layOut(fraction = this.workspace.settings.splitFraction): void {
    const width = this.panes.clientWidth;
    if (width <= 0) return;
    this.panes.style.setProperty("--split", String(clampSplit(fraction, width)));
  }

  private watchDivider(handle: HTMLElement): void {
    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      this.panes.classList.add("no-animation");
      window.document.body.style.cursor = "col-resize";
      const move = (moveEvent: PointerEvent) => {
        const rect = this.panes.getBoundingClientRect();
        const fraction = clampSplit((moveEvent.clientX - rect.left) / rect.width, rect.width);
        this.workspace.setSplitFraction(fraction);
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        window.document.body.style.cursor = "";
        this.workspace.storeSplitFraction();
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
    });
  }

  // MARK: - Scroll sync

  /// A pane the reader scrolled tells the other where to go, while the two
  /// scroll together; a jump tells both.
  private publishScroll(sync: ScrollSync): void {
    this.document.scrollSync = sync;
    const linked = this.document.scrollsLinked;
    if (movesPreview(sync.source, linked)) this.preview.syncScroll(sync);
    if (movesEditor(sync.source, linked)) this.editor.applyRemoteScroll(sync);
  }

  /// The chain: parts the panes' scrolling, or joins it again. Joined
  /// again, the editor comes to the preview, where the reader was reading:
  /// the two may have drifted far apart. The preview's position becomes the
  /// shared one, so what the editor shared while apart never reaches the
  /// preview (MarkdownDocument.scrollsLinked).
  private setScrollsLinked(linked: boolean): void {
    if (linked === this.document.scrollsLinked) return;
    this.document.scrollsLinked = linked;
    this.editor.setLinked(linked);
    const here = linked ? this.preview.position() : null;
    if (here) {
      this.document.scrollSync = here;
      this.editor.applyRemoteScroll(here);
    }
    this.showChain();
  }

  /// What the chain shows: open or closed, and only while both panes have
  /// something to scroll, since joined or apart makes no difference
  /// otherwise, as a scroll bar makes none; with nothing to do it is out of
  /// the keyboard's and the screen reader's way too.
  private showChain(): void {
    const { scrollsLinked, panesScroll } = this.document;
    this.chain.classList.toggle("is-apart", !scrollsLinked);
    this.divider.classList.toggle("has-room", panesScroll);
    this.chain.tabIndex = panesScroll ? 0 : -1;
    this.chain.setAttribute("aria-hidden", String(!panesScroll));
    const title = this.context.t(scrollsLinked ? "Scroll the panes separately" : "Scroll the panes together");
    this.chain.title = title;
    this.chain.setAttribute("aria-label", title);
  }

  /// The outline's jump: both panes go to the heading's line, and the
  /// caret follows when the editor is showing (OutlineJump).
  jumpToLine(line: number): void {
    const lineCount = Math.max(this.document.text.split("\n").length, 1);
    this.publishScroll({
      line,
      fraction: line / lineCount,
      endLine: null,
      toEndDistance: farFromTheEnd,
      source: "navigation",
    });
    if (this.mode !== "previewOnly") this.editor.placeCaret(line);
  }

  // MARK: - Settings and text

  applySettings(settings: Settings, initial = false): void {
    this.editor.applyStyle(cssEditorFontFamily(settings.editorFontName), settings.editorFontSize);
    this.preview.setStyle(
      cssFontFamily(settings.previewFontName),
      settings.previewFontSize,
      settings.previewLineHeight,
    );
    this.preview.setContentWidth(this.workspace.previewWidth.rem);
    if (!initial) this.preview.setMarkdown(this.document.text, settings.strictLineBreaks);
    this.layOut(settings.splitFraction);
  }

  /// The file's text, read again: a revert, another program's change, the
  /// file back from the Trash.
  replaceText(file: FileText): void {
    this.editor.replaceText(file.text);
    this.document.replaceText(file);
  }

  fileMoved(): void {
    this.preview.fileMoved();
  }

  perform(command: PaneCommand): void {
    // Find would open under the notice, and the formatting would edit.
    if (this.notice) return;
    switch (command.name) {
      case "find":
        this.find.open();
        return;
      case "find-next":
        this.find.step(true);
        return;
      case "find-previous":
        this.find.step(false);
        return;
      case "find-replace":
        this.find.replace();
        return;
      case "bold":
        if (this.mode !== "previewOnly") this.editor.toggleMarker(boldMarker);
        return;
      case "italic":
        if (this.mode !== "previewOnly") this.editor.toggleMarker(italicMarker);
        return;
      case "underline":
        if (this.mode !== "previewOnly") this.editor.togglePair(underlineTags[0], underlineTags[1]);
        return;
      case "strikethrough":
        if (this.mode !== "previewOnly") this.editor.toggleMarker(strikethroughMarker);
        return;
      case "link":
        if (this.mode !== "previewOnly") void this.editor.insertLink();
        return;
    }
  }

  // MARK: - Notices

  /// A notice over the panes (TrashNotice.swift): the text faded behind,
  /// and a card saying why it takes no edits, and what to do about it.
  private makeNotice(name: string, symbol: string, title: string, detail: string, button?: HTMLElement): HTMLElement {
    const notice = element("div", `notice ${name}`);
    notice.hidden = true;
    const card = element("div", "notice-card glass still");
    const drawn = element("span", "notice-symbol");
    drawn.innerHTML = symbol;
    card.append(drawn, element("h2", "notice-title", title), element("p", "notice-detail", detail));
    if (button) card.append(button);
    notice.append(card);
    this.panes.append(notice);
    return notice;
  }

  private makeTrashNotice(): HTMLElement {
    const { t } = this.context;
    const button = element("button", "trash-show", t("Show in Trash"));
    button.type = "button";
    button.addEventListener("click", () => {
      if (this.document.filePath) void this.context.lauda.invoke("doc:show-in-trash", this.document.filePath);
    });
    return this.makeNotice(
      "trash-notice",
      icons.trash,
      t("This file is in the Trash"),
      t("Put it back to keep editing."),
      button,
    );
  }

  /// The notice the document calls for: the Trash's while its file is
  /// there, whatever its encoding, and the encoding's once it is back
  /// (TRASH-01.1, ENCODING-01.3, ENCODING-01.6).
  private followNotice(): void {
    const { isInTrash, isReadOnly } = this.document;
    const notice = isInTrash ? this.trashNotice : isReadOnly ? this.encodingNotice : null;
    if (notice !== this.notice) this.showNotice(notice);
  }

  /// A notice comes, goes or gives way to the other. With one, the panes
  /// give up the keyboard and take no clicks, an open find bar closes (its
  /// matches would sit under the notice), and the editor takes no edits.
  private showNotice(notice: HTMLElement | null): void {
    this.notice = notice;
    this.trashNotice.hidden = notice !== this.trashNotice;
    this.encodingNotice.hidden = notice !== this.encodingNotice;
    if (notice) {
      const hadKeyboard = this.panes.contains(window.document.activeElement);
      this.find.close();
      this.findBar.element.inert = true;
      this.editor.setLocked(true);
      if (hadKeyboard) (window.document.activeElement as HTMLElement | null)?.blur();
    } else {
      this.findBar.element.inert = false;
      this.editor.setLocked(false);
    }
    this.setViewMode(this.mode, false);
    if (!notice && !this.element.hidden) this.focus();
  }

  destroy(): void {
    this.unsubscribe();
    this.resizeObserver.disconnect();
    this.editor.destroy();
    this.preview.destroy();
    this.status.destroy();
    this.element.remove();
  }
}
