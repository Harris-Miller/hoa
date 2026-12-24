import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { sessionEntryKey } from '../../host/sessionEntryKey.ts';
import type { filterSessionHistoryMatches } from './filterSessionHistoryMatches.ts';

export const VirtualSearchResults = ({
  matches,
  highlightedKey,
  resetKey,
  renderRow,
}: {
  readonly matches: ReturnType<typeof filterSessionHistoryMatches>;
  readonly highlightedKey: string | undefined;
  readonly resetKey: string;
  readonly renderRow: (
    entry: UnifiedHistoryEntry,
    positions: ReadonlySet<number>,
    onInteractionChange: (key: string, active: boolean) => void,
  ) => ReactNode;
}) => {
  const parentRef = useRef<HTMLDivElement>(null);
  const [activeKeys, setActiveKeys] = useState<ReadonlySet<string>>(new Set());
  const onInteractionChange = (key: string, active: boolean) => {
    setActiveKeys(previous => {
      if (previous.has(key) === active) return previous;
      const next = new Set(previous);
      if (active) next.add(key);
      else next.delete(key);
      return next;
    });
  };
  const indexByKey = useMemo(
    () => new Map(matches.map(({ entry }, index) => [sessionEntryKey(entry), index])),
    [matches],
  );
  const getItemKey = useCallback((index: number) => sessionEntryKey(matches[index].entry), [matches]);
  const virtualizer = useVirtualizer({
    count: matches.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 88,
    getItemKey,
    overscan: 8,
    useFlushSync: false,
    rangeExtractor: range =>
      [
        ...new Set([
          ...defaultRangeExtractor(range),
          ...[...activeKeys].flatMap(key => {
            const index = indexByKey.get(key);
            return index === undefined ? [] : [index];
          }),
        ]),
      ].sort((a, b) => a - b),
  });
  const lastResetKey = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (lastResetKey.current === resetKey) return;
    lastResetKey.current = resetKey;
    const index = matches.findIndex(({ entry }) => sessionEntryKey(entry) === highlightedKey);
    if (index < 0) virtualizer.scrollToOffset(0);
    else virtualizer.scrollToIndex(index, { align: 'auto' });
  }, [highlightedKey, matches, resetKey, virtualizer]);
  return (
    <div className="min-h-0 flex-1 overflow-auto" ref={parentRef}>
      {matches.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">No matching sessions</p>
      ) : (
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map(row => {
            const match = matches[row.index];
            return (
              <div
                className="absolute top-0 left-0 w-full"
                data-highlighted={sessionEntryKey(match.entry) === highlightedKey}
                data-index={row.index}
                key={row.key}
                ref={virtualizer.measureElement}
                style={{ transform: `translateY(${row.start}px)` }}
              >
                {renderRow(match.entry, match.positions, onInteractionChange)}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
