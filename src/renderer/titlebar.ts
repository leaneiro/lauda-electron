import type { TranslationKey } from "../shared/i18n";
import { rowTarget } from "../shared/keyboard-row";
import { previewWidths, type ViewMode } from "../shared/settings";
import { type RevealCause, revealSlides, scrollRevealing, truncateMiddle, wheelShift } from "../shared/tab-strip";
import { ChoiceGroup } from "./choice-group";
import type { WindowContext } from "./context";
import type { LaudaDocument } from "./document";
import { element, lightGlass } from "./dom";
import { icons, widthColumn, widthLevelIcon } from "./icons";
import { OutlinePopover } from "./outline";
import { TabDragging } from "./tab-dragging";
import { tabAnimation, type Workspace } from "./workspace";

const modes: { mode: ViewMode; key: TranslationKey; icon: string }[] = [
  { mode: "editorOnly", key: "Editor Only", icon: icons.editorOnly },
  { mode: "split", key: "Editor and Preview", icon: icons.split },
  { mode: "previewOnly", key: "Preview Only", icon: icons.previewOnly },
];

/// The title bar: the document's name, or the open documents as tabs, and
/// the toolbar's glass controls (DocumentToolbar.swift, WorkspaceTabStrip.swift).
export class TitleBar {
  private readonly title = element("div", "window-title");
  private readonly strip = element("div", "tab-strip");
  private readonly spacer = element("div", "title-spacer");
  private readonly center = element("div", "toolbar-center");
  private readonly right = element("div", "toolbar-right");
  private readonly viewModes: ChoiceGroup<ViewMode>;
  private readonly widthButton = element("button", "glass-button glass width-button is-out");
  private readonly outlineButton = element("button", "glass-button glass outline-button");
  private readonly tabs = new Map<string, HTMLElement>();
  private readonly drag: TabDragging;
  /// The selected tab stays in view as the strip narrows or widens and as a
  /// closed tab shrinks away beside it (TABS-01.3). New tabs aren't
  /// observed: an observer's first report comes a frame later and would undo
  /// a scroll by hand.
  private readonly resizes = new ResizeObserver(() => this.revealSelected("resize"));
  /// A tab's name is fitted to the room inside it, as the tab comes, is
  /// renamed or changes width: the observer measures that room exactly.
  private readonly nameRooms = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      if (target instanceof HTMLElement) this.fitName(target, contentRect.width);
    }
  });
  /// Measures names in the tabs' own font, to shorten one that doesn't fit.
  private readonly measure = document.createElement("canvas").getContext("2d");
  /// The tabs drawn sliding to where the strip has just scrolled.
  private slides: Animation[] = [];
  /// The selection the strip last followed: it follows the selection when it
  /// changes, not while the reader scrolls it by hand (TABS-02.2).
  private followedId: string | null = null;

  constructor(
    private readonly context: WindowContext,
    root: HTMLElement,
    private readonly workspace: Workspace,
  ) {
    const { lauda, t } = context;
    if (!context.isMac) {
      const menu = element("button", "menu-button");
      menu.innerHTML = icons.menu;
      menu.title = t("Menu");
      menu.setAttribute("aria-label", t("Menu"));
      menu.addEventListener("click", () => {
        const rect = menu.getBoundingClientRect();
        void lauda.invoke("window:show-menu", rect.left, rect.bottom + 4);
      });
      root.append(menu);
    }

    this.viewModes = new ChoiceGroup(
      "view-modes glass",
      t("View Mode"),
      modes.map(({ mode, key, icon }) => ({ value: mode, label: t(key), icon })),
      (mode, by) => workspace.setViewMode(mode, by === "keys" ? "stays" : "follows"),
    );

    this.drag = new TabDragging(this.strip, workspace, () => this.revealSelected("drop"));
    // The tabs are one stop for the keyboard, the selected tab; the arrows
    // move between them, selecting as they go, and Return goes to the
    // document.
    this.strip.setAttribute("role", "tablist");
    this.strip.setAttribute("aria-label", t("Open Documents"));
    this.strip.addEventListener("keydown", (event) => this.tabKey(event));
    // Over the strip the wheel and the trackpad scroll it sideways, and
    // nothing else, whichever way they turn (TABS-02.1). A dragged tab stays
    // under the pointer.
    this.strip.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        if (this.isDragging) return;
        this.strip.scrollLeft += wheelShift(event.deltaX, event.deltaY);
      },
      { passive: false },
    );
    this.resizes.observe(this.strip);

    this.widthButton.innerHTML = widthLevelIcon(0);
    this.widthButton.addEventListener("click", () => workspace.cycleWidth());

    this.outlineButton.innerHTML = icons.outline;
    this.outlineButton.title = t("Document outline");
    this.outlineButton.setAttribute("aria-label", t("Outline"));
    new OutlinePopover(context, this.outlineButton, workspace);

    root.append(this.title, this.strip, this.spacer, this.center, this.right);
    this.right.append(this.widthButton, this.outlineButton);

    lightGlass(root);

    if (context.isMac) {
      root.addEventListener("dblclick", (event) => {
        if (
          event.target === root ||
          event.target === this.spacer ||
          event.target === this.title ||
          event.target === this.strip
        ) {
          void lauda.invoke("window:title-bar-double-click");
        }
      });
    }
    this.watchWindowControls();
    workspace.onChange(() => this.render());
    this.render();
  }

  render(): void {
    const { t } = this.context;
    const workspace = this.workspace;
    const selected = workspace.selected;

    this.title.textContent = selected?.title ?? "";
    this.title.title = selected?.filePath ?? selected?.title ?? "";
    this.title.classList.toggle("is-hidden", workspace.showsTabs);
    this.title.hidden = workspace.showsTabs;
    this.strip.hidden = !workspace.showsTabs;
    this.strip.classList.toggle("is-out", !workspace.tabsAreIn);
    this.renderTabs();

    // One document keeps the picker in the middle of the bar; with tabs it
    // joins the controls on the right.
    const picker = this.viewModes.element;
    const pickerParent = workspace.showsTabs ? this.right : this.center;
    if (picker.parentElement !== pickerParent) {
      if (workspace.showsTabs) this.right.prepend(picker);
      else this.center.append(picker);
    }
    this.viewModes.show(workspace.viewMode);

    const width = workspace.previewWidth;
    const next = previewWidths[(width.level + 1) % previewWidths.length] ?? width;
    const isShown = workspace.viewMode === "previewOnly";
    this.widthButton.classList.toggle("is-out", !isShown);
    this.widthButton.setAttribute("aria-hidden", String(!isShown));
    this.widthButton.tabIndex = isShown ? 0 : -1;
    this.widthButton.title = t("Text width: %@. Next: %@", t(width.key), t(next.key));
    this.widthButton.setAttribute("aria-label", t("Text width: %@", t(width.key)));
    const column = this.widthButton.querySelector<SVGRectElement>(".width-column");
    if (column) {
      const size = widthColumn(width.level);
      column.style.width = `${size}px`;
      column.style.x = `${11 - size / 2}px`;
    }

    // Last, once the picker has taken its place beside the strip.
    if ((selected?.id ?? null) !== this.followedId) this.revealSelected("selection");
  }

  private get isDragging(): boolean {
    return this.strip.querySelector(".tab.is-dragged") !== null;
  }

  /// Scrolls the strip as little as it takes to bring the selected tab
  /// wholly into view, its focus ring included (TABS-01.2, TABS-02.3).
  /// During a drag the strip holds still, so the dragged tab stays under the
  /// pointer, and the drag's end brings the selected tab into view
  /// (TabDragging). Until the strip has followed a selection, the next
  /// render tries again. Whether it slides there or jumps is the native
  /// strip's rule (`revealSlides`).
  private revealSelected(cause: RevealCause): void {
    const selected = this.workspace.selected;
    const tab = selected && this.tabs.get(selected.id);
    if (!tab || this.strip.hidden || this.isDragging) return;
    this.followedId = selected.id;
    // The strip's padding is the room the ring and the shadow take.
    const ring = Number.parseFloat(getComputedStyle(this.strip).paddingLeft);
    const from = this.strip.scrollLeft;
    // Where the tab is laid out, not drawn: one still coming in is smaller.
    this.strip.scrollLeft = scrollRevealing(
      { left: tab.offsetLeft - ring, right: tab.offsetLeft + tab.offsetWidth + ring },
      { scrollLeft: from, width: this.strip.clientWidth, scrollWidth: this.strip.scrollWidth },
    );
    const distance = this.strip.scrollLeft - from;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (distance !== 0 && revealSlides(cause, { reduced, tabsAreIn: this.workspace.tabsAreIn })) {
      this.slide(distance);
    }
  }

  /// The strip has already scrolled, so all the page measures is where it
  /// arrives; only the drawing slides, every tab from where it was shown to
  /// its place, as the native strip's offset eases out over a tab's
  /// animation. A slide still on its way goes on from where it is.
  private slide(distance: number): void {
    const tabs = [...this.strip.querySelectorAll<HTMLElement>(".tab")];
    const [first] = tabs;
    const underway = first ? Number.parseFloat(getComputedStyle(first).translate) || 0 : 0;
    for (const animation of this.slides) animation.cancel();
    this.slides = tabs.map((each) =>
      each.animate({ translate: [`${distance + underway}px`, "0px"] }, { duration: tabAnimation, easing: "ease-out" }),
    );
  }

  /// Shows as much of a tab's name as fits `room`, shortened in the middle as
  /// the native tab's is. The whole name stays the tab's label.
  private fitName(tab: HTMLElement, room: number): void {
    const title = tab.querySelector<HTMLElement>(".tab-title");
    const name = tab.getAttribute("aria-label") ?? "";
    if (!title || !this.measure || tab.classList.contains("is-leaving")) return;
    const measure = this.measure;
    measure.font = getComputedStyle(title).font;
    const shown = truncateMiddle(name, (text) => measure.measureText(text).width <= room);
    if (title.textContent !== shown) title.textContent = shown;
  }

  private renderTabs(): void {
    // A lone document has a title, not a tab: on the way from two documents
    // to one both tabs go, and the title bar changes once they have.
    const documents = this.workspace.documents.length >= 2 ? this.workspace.documents : [];
    const present = new Set<string>(documents.map((d) => d.id));

    for (const [id, tab] of this.tabs) {
      if (present.has(id) || tab.classList.contains("is-leaving") || tab.classList.contains("is-fading")) continue;
      // A tab closed with others still open leaves its room to them; the last
      // two go together, and fade where they stand as the strip goes with them.
      this.drag.cancel();
      tab.classList.add(documents.length === 0 ? "is-fading" : "is-leaving");
      // Shrinking away, it moves the tabs after it.
      this.resizes.observe(tab);
      window.setTimeout(() => {
        this.resizes.unobserve(tab);
        this.nameRooms.unobserve(tab);
        tab.remove();
      }, tabAnimation);
      this.tabs.delete(id);
    }

    let previous: HTMLElement | null = null;
    for (const document of documents) {
      let tab = this.tabs.get(document.id);
      if (!tab) {
        this.drag.cancel();
        tab = this.makeTab(document);
        this.tabs.set(document.id, tab);
        this.nameRooms.observe(tab);
        if (this.workspace.tabsAreIn) {
          tab.classList.add("is-entering");
          const entering = tab;
          requestAnimationFrame(() => requestAnimationFrame(() => entering.classList.remove("is-entering")));
        }
      }
      this.updateTab(tab, document);
      const expected: Element | null = previous ? previous.nextElementSibling : this.strip.firstElementChild;
      if (expected !== tab) {
        if (previous) previous.after(tab);
        else this.strip.prepend(tab);
      }
      previous = tab;
    }
  }

  private makeTab(document: LaudaDocument): HTMLElement {
    const tab = element("div", "tab glass");
    tab.setAttribute("role", "tab");
    const close = element("button", "tab-close");
    // Closing from the keyboard is Close Tab's shortcut, on the selected tab.
    close.tabIndex = -1;
    close.innerHTML = `<span class="icon-x">${icons.close}</span><span class="icon-dot">${icons.dot}</span>`;
    const title = element("span", "tab-title");
    tab.append(close, title);
    tab.addEventListener("click", () => {
      if (this.drag.pressWasAClick) this.workspace.select(document);
    });
    // Dragged along the strip, a tab takes a new place among the others.
    tab.addEventListener("pointerdown", (event) => this.drag.press(event, tab, document));
    // The wheel closes the tab it is clicked on, wherever on it.
    tab.addEventListener("mousedown", (event) => {
      if (event.button === 1) event.preventDefault();
    });
    tab.addEventListener("auxclick", (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      void this.workspace.closeTab(document);
    });
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      void this.workspace.closeTab(document);
    });
    return tab;
  }

  private updateTab(tab: HTMLElement, document: LaudaDocument): void {
    const { t } = this.context;
    const isSelected = document === this.workspace.selected;
    tab.classList.toggle("is-selected", isSelected);
    tab.setAttribute("aria-selected", String(isSelected));
    tab.tabIndex = isSelected ? 0 : -1;
    const renamed = tab.getAttribute("aria-label") !== document.title;
    tab.setAttribute("aria-label", document.title);
    tab.classList.toggle("clear", !isSelected);
    tab.classList.toggle("is-edited", document.isEdited);
    tab.title = document.filePath ?? document.title;
    if (renamed) {
      // Observed anew, the tab is measured and its name fitted before it is drawn.
      this.nameRooms.unobserve(tab);
      this.nameRooms.observe(tab);
    }
    const close = tab.querySelector<HTMLElement>(".tab-close");
    close?.setAttribute(
      "aria-label",
      document.isEdited ? t("Close %@, unsaved", document.title) : t("Close %@", document.title),
    );
  }

  private tabKey(event: KeyboardEvent): void {
    const documents = this.workspace.documents;
    const selected = this.workspace.selected;
    if (!selected || documents.length < 2) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.workspace.view(selected)?.focus();
      return;
    }
    const target = documents[rowTarget(event.key, documents.indexOf(selected), documents.length) ?? -1];
    if (!target) return;
    event.preventDefault();
    this.workspace.select(target, "stays");
    // The strip has brought the tab into view, and is still sliding it
    // there: the focus scrolling to where it is drawn would undo that.
    this.tabs.get(target.id)?.focus({ preventScroll: true });
  }

  /// Windows and Linux draw the window's buttons over the right end of the
  /// title bar; the controls stop short of them.
  private watchWindowControls(): void {
    const overlay = (
      navigator as Navigator & {
        windowControlsOverlay?: {
          visible: boolean;
          getTitlebarAreaRect(): DOMRect;
          addEventListener(type: string, listener: () => void): void;
        };
      }
    ).windowControlsOverlay;
    if (!overlay || this.context.isMac) return;
    // Until the system reports where its buttons are, the room measured for
    // them on each system (set at startup) stands.
    const update = () => {
      const rect = overlay.getTitlebarAreaRect();
      if (!overlay.visible || rect.width <= 0) return;
      const room = Math.max(window.innerWidth - (rect.x + rect.width), 0);
      document.documentElement.style.setProperty("--window-controls-room", `${room}px`);
    };
    overlay.addEventListener("geometrychange", update);
    window.addEventListener("resize", update);
    update();
  }
}
