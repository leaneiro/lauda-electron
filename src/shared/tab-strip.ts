// The tab strip that scrolls sideways when its tabs, already at their
// narrowest, don't fit beside the title bar's controls (TABS-01, TABS-02).

/// The strip as the page measures it: how far it is scrolled, how much of it
/// shows, and how wide its tabs are side by side.
export interface StripView {
  scrollLeft: number;
  width: number;
  scrollWidth: number;
}

/// Where the strip scrolls to bring a tab wholly into view: only as far as
/// it takes, the tab landing against the edge it came in from, and nowhere
/// when it is in view already (TABS-02.3). `left` and `right` are the tab's
/// edges in the strip's content, with the room its focus ring takes. A tab
/// wider than the strip shows its start.
export function scrollRevealing(tab: { left: number; right: number }, view: StripView): number {
  const furthest = Math.max(view.scrollWidth - view.width, 0);
  const within = (offset: number) => Math.min(Math.max(offset, 0), furthest);
  if (tab.left < view.scrollLeft || tab.right - tab.left > view.width) return within(tab.left);
  if (tab.right > view.scrollLeft + view.width) return within(tab.right - view.width);
  return within(view.scrollLeft);
}

/// How far a turn of the wheel or a slide on the trackpad moves the strip
/// sideways (TABS-02.1): down, the way a document goes down, toward the last
/// tab, and a sideways slide the way it slides. A slide that goes both ways
/// moves it by its larger part.
export function wheelShift(deltaX: number, deltaY: number): number {
  return Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
}

/// What brings the strip to the selected tab.
export type RevealCause = "selection" | "resize" | "drop";

/// Whether the strip slides to the selected tab or jumps there, as the
/// native strip does (TabStripScroll.swift): it slides when the selection or
/// the tabs change, and jumps as the strip's width changes, while the tabs
/// first come in as the window opens, and with reduced motion. A tab dropped
/// from a drag jumps too: its landing already slides every tab into place.
export function revealSlides(cause: RevealCause, motion: { reduced: boolean; tabsAreIn: boolean }): boolean {
  return cause === "selection" && motion.tabsAreIn && !motion.reduced;
}

/// A tab's name shortened in the middle to fit, as the native tab's is
/// (`truncationMode(.middle)`): as much of its start and its end as `fits`
/// the tab, the ellipsis between, and never a character cut in two.
export function truncateMiddle(name: string, fits: (shown: string) => boolean): string {
  if (fits(name)) return name;
  const characters = [...new Intl.Segmenter().segment(name)].map(({ segment }) => segment);
  const keeping = (count: number) => {
    const start = Math.ceil(count / 2);
    return `${characters.slice(0, start).join("")}…${characters.slice(characters.length - (count - start)).join("")}`;
  };
  let fitting = 0;
  let tooMany = characters.length;
  while (tooMany - fitting > 1) {
    const count = Math.floor((fitting + tooMany) / 2);
    if (fits(keeping(count))) fitting = count;
    else tooMany = count;
  }
  return keeping(fitting);
}
