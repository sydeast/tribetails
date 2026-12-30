import { useEffect, useRef, type RefObject } from 'react';

/**
 * #2912: shows the draft, and keeps it where it was shown while the page above
 * it is still loading.
 *
 * #2062 scrolled to the draft once, with a smooth scroll. The draft sits under
 * Recipient context, whose dossier, 411 and message recap arrive one by one.
 * Each one that lands makes the page taller above the draft, so the draft slid
 * down, off the screen, after the scroll had finished. The browser's own scroll
 * anchoring does not catch it. Measured in Chromium with the screen's layout: a
 * panel that grows by 800px after the scroll leaves the draft about 800px lower.
 *
 * So on every change of height, the page moves by as much as the draft did.
 * The draft and its buttons stay under the pointer. It stops as soon as the
 * operator works anywhere outside the draft, where moving the page would pull
 * away what they are using.
 */

/** How far the page has to move to put the draft back, or 0 to leave it. Pure. */
export function draftShift(before: number, after: number, height: number, viewport: number): number {
  const wasOnScreen = before < viewport && before + height > 0;
  const moved = after - before;
  return wasOnScreen && Math.abs(moved) >= 1 ? moved : 0;
}

/**
 * `reveal` counts up once for each draft to show; 0 shows nothing. `panel` is
 * the draft's own card and `focusOn` what takes the cursor inside it.
 */
export function useDraftInView(
  reveal: number,
  panel: RefObject<HTMLElement | null>,
  focusOn: RefObject<HTMLElement | null>,
): void {
  // Read at the time a draft is shown, never a reason to show it again.
  const latest = useRef({ panel, focusOn });
  latest.current = { panel, focusOn };

  useEffect(() => {
    if (reveal === 0) return;
    const card = latest.current.panel.current;
    if (card === null) return;
    // At once, not smooth: a smooth scroll aims at where the draft was when it
    // set off, and the page can grow on the way.
    card.scrollIntoView?.({ behavior: 'auto', block: 'start' });
    latest.current.focusOn.current?.focus({ preventScroll: true });

    const column = card.parentElement;
    if (typeof ResizeObserver === 'undefined' || column === null) return;

    let top = card.getBoundingClientRect().top;
    const seen = () => {
      top = card.getBoundingClientRect().top;
    };
    // The browser's anchoring would move the page a second time.
    const root = document.documentElement;
    const anchoring = root.style.overflowAnchor;
    root.style.overflowAnchor = 'none';
    const observer = new ResizeObserver(() => {
      const box = card.getBoundingClientRect();
      const shift = draftShift(top, box.top, box.height, window.innerHeight);
      if (shift !== 0) window.scrollBy({ top: shift, behavior: 'auto' });
      seen();
    });
    const stop = () => {
      observer.disconnect();
      window.removeEventListener('scroll', seen, true);
      document.removeEventListener('pointerdown', onWork, true);
      document.removeEventListener('keydown', onWork, true);
      root.style.overflowAnchor = anchoring;
    };
    const onWork = (e: Event) => {
      if (!(e.target instanceof Node && card.contains(e.target))) stop();
    };
    observer.observe(column);
    window.addEventListener('scroll', seen, true);
    document.addEventListener('pointerdown', onWork, true);
    document.addEventListener('keydown', onWork, true);
    return stop;
  }, [reveal]);
}
