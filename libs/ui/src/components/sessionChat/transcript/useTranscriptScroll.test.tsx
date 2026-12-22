// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { useTranscriptScroll } from './useTranscriptScroll.ts';

afterEach(cleanup);

const Probe = ({ items, resetToTop = false }: { readonly items: number; readonly resetToTop?: boolean }) => {
  const { onScroll, ref, repin } = useTranscriptScroll([items], resetToTop);
  return (
    <div data-testid="scroll" onScroll={onScroll} ref={ref}>
      <button onClick={repin} type="button">
        repin
      </button>
    </div>
  );
};

// happy-dom has no layout: stub the metrics the hook reads.
const stubLayout = (element: HTMLElement, scrollHeight: number) => {
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: 100 });
};

describe('useTranscriptScroll', () => {
  it('follows new content while pinned, stops when the user scrolls up, and re-pins on request', () => {
    const { rerender } = render(<Probe items={1} />);
    const scroll = screen.getByTestId('scroll');
    stubLayout(scroll, 500);
    rerender(<Probe items={2} />);
    assert.strictEqual(scroll.scrollTop, 500);

    scroll.scrollTop = 100; // far from the bottom (500 - 100 - 100 > threshold)
    fireEvent.scroll(scroll);
    stubLayout(scroll, 900);
    rerender(<Probe items={3} />);
    assert.strictEqual(scroll.scrollTop, 100);

    fireEvent.click(screen.getByRole('button', { name: 'repin' }));
    rerender(<Probe items={4} />);
    assert.strictEqual(scroll.scrollTop, 900);
  });

  it('stays pinned when the user is within the bottom threshold', () => {
    const { rerender } = render(<Probe items={1} />);
    const scroll = screen.getByTestId('scroll');
    stubLayout(scroll, 500);
    scroll.scrollTop = 380; // 500 - 380 - 100 = 20 <= 48
    fireEvent.scroll(scroll);
    stubLayout(scroll, 700);
    rerender(<Probe items={2} />);
    assert.strictEqual(scroll.scrollTop, 700);
  });

  it('stays pinned when content grows by more than the threshold before the scroll event arrives', () => {
    const { rerender } = render(<Probe items={1} />);
    const scroll = screen.getByTestId('scroll');
    stubLayout(scroll, 500);
    rerender(<Probe items={2} />);
    assert.strictEqual(scroll.scrollTop, 500);

    // A batch of streamed text lands (the gap is now 500px) before the browser delivers the scroll event of our own
    // scroll to the bottom: the scroll position did not move up, so this is growth, not the user scrolling away.
    stubLayout(scroll, 1100);
    fireEvent.scroll(scroll);
    rerender(<Probe items={3} />);
    assert.strictEqual(scroll.scrollTop, 1100);

    // Scrolling up by the user still unpins.
    scroll.scrollTop = 200;
    fireEvent.scroll(scroll);
    stubLayout(scroll, 1500);
    rerender(<Probe items={4} />);
    assert.strictEqual(scroll.scrollTop, 200);
  });

  it('holds the empty state at the top', () => {
    const { rerender } = render(<Probe items={1} />);
    const scroll = screen.getByTestId('scroll');
    stubLayout(scroll, 500);
    scroll.scrollTop = 300;
    rerender(<Probe items={2} resetToTop />);
    assert.strictEqual(scroll.scrollTop, 0);
  });
});
