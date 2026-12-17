import { useCallback, useLayoutEffect, useRef } from 'react';
import type { DependencyList, RefObject, UIEvent } from 'react';

export const CHAT_SCROLL_BOTTOM_THRESHOLD_PX = 48;

/**
 * Pin a scroll container to its bottom while content grows, until the user scrolls up. `repin` sticks it again (a
 * different session); `resetToTop` keeps it at the top (empty state) without changing the pin.
 */
export const useTranscriptScroll = (
  deps: DependencyList,
  resetToTop: boolean,
): {
  readonly onScroll: (event: UIEvent<HTMLElement>) => void;
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly repin: () => void;
} => {
  const ref = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const repin = useCallback(() => {
    pinnedRef.current = true;
  }, []);
  const onScroll = useCallback((event: UIEvent<HTMLElement>) => {
    const target = event.currentTarget;
    pinnedRef.current = target.scrollHeight - target.scrollTop - target.clientHeight <= CHAT_SCROLL_BOTTOM_THRESHOLD_PX;
  }, []);

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    if (resetToTop) {
      element.scrollTop = 0;
      return;
    }
    if (!pinnedRef.current) return;
    element.scrollTop = element.scrollHeight;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- caller supplies the content dependencies
  }, [...deps, resetToTop]);

  return { onScroll, ref, repin };
};
