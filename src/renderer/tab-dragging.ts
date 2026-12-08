import { TabDrag } from "../shared/tab-drag";
import type { LaudaDocument } from "./document";
import { tabAnimation, type Workspace } from "./workspace";

/// How far the pointer goes before a press on a tab becomes a drag; less is
/// still a click.
const dragThreshold = 4;

/// Dragging a tab along the strip to reorder it, as the native strip does:
/// the tab follows the pointer, the others make room for it, and the order
/// it is dropped in becomes the workspace's (and the session's). The rules
/// are TabDrag's; this carries them out on the page.
export class TabDragging {
  /// Ends the press or the drag under way, if any, without a new order.
  private stop: (() => void) | null = null;
  /// Whether the last press on a tab became a drag. Let go, a drag is no
  /// click, as natively, even one that a tab opening ended under it.
  private dragged = false;

  constructor(
    private readonly strip: HTMLElement,
    private readonly workspace: Workspace,
    /// Brings the selected tab into view, which a drag holds off until the
    /// tab is let go (TABS-01.2).
    private readonly revealSelected: () => void,
  ) {}

  /// A tab opened or closed during a drag changes the places it measures
  /// against: the drag ends there, every tab back in its place.
  cancel(): void {
    this.stop?.();
  }

  /// Whether the click that comes as a press is let go is a click, or the
  /// end of a drag.
  get pressWasAClick(): boolean {
    return !this.dragged;
  }

  /// A press on a tab, which becomes a drag once the pointer moves sideways.
  /// The close button keeps its own presses.
  press(event: PointerEvent, tab: HTMLElement, document: LaudaDocument): void {
    this.dragged = false;
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest(".tab-close"))) return;
    // A tab on its way out takes room until it is gone, and the others slide
    // over it: a drag begun meanwhile would measure against moving places.
    // A click still selects.
    if (this.strip.querySelector(".tab.is-leaving")) return;
    this.stop?.();
    const tabs = [...this.strip.querySelectorAll<HTMLElement>(".tab:not(.is-leaving):not(.is-fading)")];
    const from = tabs.indexOf(tab);
    const [first, second] = tabs;
    // A lone tab, or one on its way out, stays where it is.
    if (from < 0 || !first || !second) return;
    // The tabs as laid out, not as drawn: one still coming in, or sliding
    // into place after a drop, would skew what the drag measures against.
    const gap = second.offsetLeft - first.offsetLeft - first.offsetWidth;
    const drag = new TabDrag(
      from,
      tabs.map((each) => each.offsetWidth),
      gap,
    );
    const start = event.clientX;
    let dragging = false;

    const move = (moveEvent: PointerEvent) => {
      // The primary pointer's moves, even another pointer's: in Ubuntu under
      // UTM (XWayland) the press and the release came as the mouse, and the
      // moves between them as a pen with an id of its own (seen with a
      // diagnostic panel), so the drag never began. A finger doesn't steer
      // a press it didn't make.
      if (!moveEvent.isPrimary) return;
      if (moveEvent.pointerType === "touch" && event.pointerType !== "touch") return;
      // A move never ends the drag, whatever button it reports: the page
      // makes up moves of its own when the tabs move under a still pointer,
      // with the button up and where the pointer last was (seen under
      // Playwright on macOS), and taking one for a release ended drags at
      // once. The release comes to this window wherever it happens.
      drag.translation = moveEvent.clientX - start;
      if (!dragging) {
        if (Math.abs(drag.translation) < dragThreshold) return;
        dragging = true;
        // Only a drag keeps the pointer: a press let go away from its tab
        // is no click, as before tabs could be dragged.
        tab.setPointerCapture(event.pointerId);
        // Marked before it is selected: the strip doesn't scroll a dragged
        // tab into view, which would pull it from under the pointer.
        tab.classList.add("is-dragged");
        this.workspace.select(document);
      }
      tab.style.transform = `translateX(${drag.shift}px)`;
      tabs.forEach((other, index) => {
        if (other !== tab) other.style.transform = `translateX(${drag.roomOffset(index)}px)`;
      });
    };
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      // Where it is let go is where it lands, whichever move came last.
      drag.translation = upEvent.clientX - start;
      finish(true);
    };
    const cancelled = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId === event.pointerId) finish(false);
    };
    const finish = (drops: boolean) => {
      this.stop = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancelled);
      if (!dragging) return;
      this.dragged = true;
      if (tab.hasPointerCapture(event.pointerId)) tab.releasePointerCapture(event.pointerId);
      const target = drag.target;
      this.settle(tabs, tab, drops && target !== from ? () => this.workspace.moveTab(document, target) : null);
    };
    this.stop = () => finish(false);
    // The window's, not the tab's: before the pointer is kept, it can move
    // off the tab on its way to becoming a drag.
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancelled);
  }

  /// The end of a drag, with a new order or without one: every tab slides
  /// from where it is drawn into its place in the order that stands, the
  /// dragged one from under the pointer and over the others until it is
  /// there, in a strip scrolled to show it whole.
  private settle(tabs: HTMLElement[], tab: HTMLElement, reorder: (() => void) | null): void {
    const before = tabs.map((each) => each.getBoundingClientRect().left);
    this.strip.classList.add("is-settling");
    // No tab is dragged any more, so the reveal below goes ahead.
    tab.classList.replace("is-dragged", "is-landing");
    for (const each of tabs) each.style.transform = "";
    reorder?.();
    // Scrolled before the places are measured, the slide takes the scroll
    // in, and nothing jumps.
    this.revealSelected();
    const shifts = tabs.map((each, index) => (before[index] ?? 0) - each.getBoundingClientRect().left);
    tabs.forEach((each, index) => {
      each.style.transform = `translateX(${shifts[index]}px)`;
    });
    // Styled where they were drawn while nothing animates: taken together
    // with the transitions coming back, the shifts would animate from the
    // new places instead of to them.
    tab.getBoundingClientRect();
    this.strip.classList.remove("is-settling");
    requestAnimationFrame(() => {
      for (const each of tabs) each.style.transform = "";
    });
    window.setTimeout(() => tab.classList.remove("is-landing"), tabAnimation);
  }
}
