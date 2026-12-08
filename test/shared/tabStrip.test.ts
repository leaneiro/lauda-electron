import { describe, expect, it } from "vitest";
import { revealSlides, type StripView, scrollRevealing, truncateMiddle, wheelShift } from "../../src/shared/tab-strip";

const tab = (number: number) => ({ left: (number - 1) * 54, right: number * 54 });

const twenty = (scrollLeft: number, width = 430): StripView => ({ scrollLeft, width, scrollWidth: 1080 });

function revealed(number: number, view: StripView): boolean {
  const scrollLeft = scrollRevealing(tab(number), view);
  return tab(number).left >= scrollLeft && tab(number).right <= scrollLeft + view.width;
}

describe("the tab strip", () => {
  it("TABS-01.1 a strip whose tabs don't fit reaches every one of them, and one whose tabs fit doesn't scroll", () => {
    expect(scrollRevealing(tab(20), twenty(0))).toBe(650);
    for (let number = 1; number <= 20; number++) {
      const scrollLeft = scrollRevealing(tab(number), twenty(0));
      expect(scrollLeft).toBeGreaterThanOrEqual(0);
      expect(scrollLeft).toBeLessThanOrEqual(650);
      expect(revealed(number, twenty(0))).toBe(true);
    }
    expect(scrollRevealing({ left: -3, right: 51 }, twenty(300))).toBe(0);
    expect(scrollRevealing({ left: 1029, right: 1083 }, twenty(0))).toBe(650);

    for (let number = 1; number <= 10; number++) {
      expect(scrollRevealing(tab(number), { scrollLeft: 0, width: 700, scrollWidth: 540 })).toBe(0);
    }
    expect(scrollRevealing(tab(20), { scrollLeft: 650, width: 1100, scrollWidth: 1080 })).toBe(0);
    expect(scrollRevealing(tab(7), { scrollLeft: 650, width: 430, scrollWidth: 378 })).toBe(0);
  });

  it("TABS-01.2 the tab that becomes active comes whole into view", () => {
    expect(revealed(9, twenty(2))).toBe(true);
    expect(revealed(9, twenty(30))).toBe(true);
    expect(revealed(1, twenty(650))).toBe(true);
    expect(revealed(20, twenty(0))).toBe(true);
    expect(revealed(21, { scrollLeft: 0, width: 430, scrollWidth: 1134 })).toBe(true);
    expect(revealed(3, { scrollLeft: 596, width: 430, scrollWidth: 1026 })).toBe(true);
  });

  it("TABS-01.3 the active tab stays whole in view as the strip's width changes", () => {
    expect(revealed(20, twenty(650, 300))).toBe(true);
    expect(revealed(20, twenty(480, 600))).toBe(true);
    expect(revealed(1, { scrollLeft: 0, width: 430, scrollWidth: 972 })).toBe(true);
    expect(revealed(5, { scrollLeft: 324, width: 430, scrollWidth: 972 })).toBe(true);
  });

  it("TABS-02.1 rolling down or swiping toward the end moves the strip toward the last tab, and back toward the first", () => {
    expect(wheelShift(0, 100)).toBeGreaterThan(0);
    expect(wheelShift(0, 4)).toBeGreaterThan(0);
    expect(wheelShift(0, -100)).toBeLessThan(0);
    expect(wheelShift(0, -4)).toBeLessThan(0);
    expect(wheelShift(40, 0)).toBeGreaterThan(0);
    expect(wheelShift(-40, 0)).toBeLessThan(0);
  });

  it("TABS-02.3 the strip scrolls only as far as the active tab needs, against the edge it came in by", () => {
    expect(scrollRevealing(tab(9), twenty(2))).toBe(56);
    expect(scrollRevealing(tab(9), twenty(30))).toBe(56);
    expect(scrollRevealing(tab(6), twenty(650))).toBe(270);
    expect(scrollRevealing(tab(6), twenty(300))).toBe(270);
    expect(scrollRevealing(tab(5), twenty(30))).toBe(30);
    expect(scrollRevealing(tab(9), twenty(56))).toBe(56);
    expect(scrollRevealing(tab(9), twenty(432))).toBe(432);
  });
});

// The strip slides to the selected tab as the native one does
// (TabStripScroll.swift): when the selection or the tabs change, and only
// then.
describe("when the strip slides", () => {
  const moving = { reduced: false, tabsAreIn: true };

  it("slides to a tab that comes to be selected", () => {
    expect(revealSlides("selection", moving)).toBe(true);
  });

  it("jumps as the strip's width changes, and to a tab dropped from a drag", () => {
    expect(revealSlides("resize", moving)).toBe(false);
    expect(revealSlides("drop", moving)).toBe(false);
  });

  it("jumps while the tabs first come in, as the window opens", () => {
    expect(revealSlides("selection", { reduced: false, tabsAreIn: false })).toBe(false);
  });

  it("jumps with reduced motion", () => {
    expect(revealSlides("selection", { reduced: true, tabsAreIn: true })).toBe(false);
  });
});

// A tab's name shortened in the middle, as the native tab's is
// (truncationMode(.middle)).
describe("a tab's name in the room it has", () => {
  const fitsIn = (characters: number) => (shown: string) =>
    [...new Intl.Segmenter().segment(shown)].length <= characters;

  it("shows a name that fits as it is", () => {
    expect(truncateMiddle("01.md", fitsIn(9))).toBe("01.md");
  });

  it("keeps as much of the start and the end as fits, the ellipsis between", () => {
    expect(truncateMiddle("notes-from-the-meeting.md", fitsIn(9))).toBe("note…g.md");
    expect(truncateMiddle("notes-from-the-meeting.md", fitsIn(10))).toBe("notes…g.md");
  });

  it("never cuts a character in two", () => {
    const coder = "\u{1F469}\u{200D}\u{1F4BB}";
    expect(truncateMiddle(`${coder.repeat(5)}.md`, fitsIn(4))).toBe(`${coder.repeat(2)}…d`);
  });

  it("shows the ellipsis alone when nothing more fits", () => {
    expect(truncateMiddle("notes.md", fitsIn(1))).toBe("…");
  });
});
