// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { draftShift, useDraftInView } from './draftInView';
/**
 * #2912: the draft was scrolled to once, and what loaded above it afterwards
 * pushed it off the screen again. jsdom lays nothing out, so the tests move the
 * card and report the height change the way a browser does.
 */
let grew: () => void = () => {};
let observing = false;
let cardTop = 0;
const scrollBy = vi.fn();
const scrollIntoView = vi.fn();
class FakeResizeObserver {
  constructor(callback: () => void) {
    grew = callback;
  }
  observe() {
    observing = true;
  }
  unobserve() {}
  disconnect() {
    observing = false;
  }
}
const original = Element.prototype.scrollIntoView;
beforeEach(() => {
  observing = false;
  cardTop = 0;
  scrollBy.mockReset();
  scrollIntoView.mockReset();
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('scrollBy', scrollBy);
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = original;
});
function Page({ reveal }: { reveal: number }) {
  const card = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  useDraftInView(reveal, card, words);
  return (
    <div>
      <button type="button">Above</button>
      <div ref={card} data-testid="card">
        <textarea aria-label="Draft" ref={words} />
      </div>
    </div>
  );
}
function open(reveal = 1) {
  const view = render(<Page reveal={reveal} />);
  const card = screen.getByTestId('card');
  card.getBoundingClientRect = () => ({ top: cardTop, height: 400 }) as DOMRect;
  // The hook read the card's place on mount; a scroll event has it read again.
  act(() => void window.dispatchEvent(new Event('scroll')));
  return view;
}
describe('draftShift', () => {
  it('is how far the draft moved', () => {
    expect(draftShift(20, 820, 400, 900)).toBe(800);
    expect(draftShift(300, 100, 400, 900)).toBe(-200);
  });
  it('is nothing when the draft was off the screen, or did not move', () => {
    expect(draftShift(950, 1200, 400, 900)).toBe(0);
    expect(draftShift(-500, 0, 400, 900)).toBe(0);
    expect(draftShift(20, 20.4, 400, 900)).toBe(0);
  });
});
describe('useDraftInView', () => {
  it('shows the draft and puts the cursor in it', () => {
    open();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Draft')).toHaveFocus();
  });
  it('moves the page with the draft each time something above it loads', () => {
    open();
    cardTop = 800;
    act(() => grew());
    expect(scrollBy).toHaveBeenCalledWith({ top: 800, behavior: 'auto' });
  });
  it('lets go once the operator works outside the draft, and not while they work in it', () => {
    open();
    fireEvent.pointerDown(screen.getByLabelText('Draft'));
    fireEvent.keyDown(screen.getByLabelText('Draft'), { key: 'a' });
    expect(observing).toBe(true);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Above' }));
    expect(observing).toBe(false);
  });
  it('does nothing before there is a draft, and shows each new one', () => {
    const { rerender, unmount } = open(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
    rerender(<Page reveal={1} />);
    rerender(<Page reveal={2} />);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    unmount();
    expect(observing).toBe(false);
  });
});
