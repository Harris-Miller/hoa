/** Dev-only virtualized view of the active session's preloaded `@` FS listing. */
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef, useState } from 'react';
import type { FC } from 'react';

import { Input } from '#ui/input';

import { useSelectedSessionFsListing } from '../../atoms/useSelectedSessionFsListing.ts';
import { listingPathBoldFrom } from '../../host/fdListing.ts';
import { ListingEntryIcon } from '../fileChipIcons/FileChipIconView.tsx';
import { HighlightFzfChars } from '../HighlightFzfChars.tsx';
import { filterFsListingMatches } from '../sessionChat/composer/menu/filterFsListingEntries.ts';

const ROW_HEIGHT_PX = 36;

export const FsMentionListingTab: FC = () => {
  const [query, setQuery] = useState('');
  const parentRef = useRef<HTMLDivElement>(null);

  const { fsListing, listingKey, selectedSessionId } = useSelectedSessionFsListing();

  const filtered = useMemo(() => {
    if (selectedSessionId === undefined || listingKey === null) {
      return [];
    }
    return filterFsListingMatches(fsListing.entries, query);
  }, [fsListing.entries, listingKey, query, selectedSessionId]);

  const entryCount = selectedSessionId === undefined || listingKey === null ? 0 : fsListing.entries.length;

  // TanStack Virtual returns non-memoizable helpers; React Compiler skips this call site.
  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    estimateSize: () => ROW_HEIGHT_PX,
    getScrollElement: () => parentRef.current,
    overscan: 12,
    useFlushSync: false,
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border p-3">
        <Input
          aria-label="Filter paths"
          onChange={event => {
            setQuery(event.target.value);
          }}
          placeholder="Filter paths (fzf)"
          value={query}
        />
        <span className="text-xs text-muted-foreground">
          {selectedSessionId === undefined
            ? 'No active session'
            : fsListing.status === 'loading'
              ? 'Loading listing…'
              : `${filtered.length} / ${entryCount} entries`}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" ref={parentRef}>
        {filtered.length === 0 ? (
          <p className="m-0 px-3 py-2 text-sm text-muted-foreground">
            {selectedSessionId === undefined ? 'Select a session to inspect its @ listing.' : 'No matches'}
          </p>
        ) : (
          <div className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map(virtualRow => {
              const match = filtered.at(virtualRow.index);
              if (match == null) {
                return null;
              }
              const { boldFrom, path } = listingPathBoldFrom(match.entry);
              return (
                <div
                  className="absolute top-0 left-0 flex w-full items-center gap-1.5 overflow-hidden px-3"
                  key={virtualRow.key}
                  style={{ height: virtualRow.size, transform: `translateY(${virtualRow.start}px)` }}
                >
                  <ListingEntryIcon entry={match.entry} sx={{ fontSize: '1rem', height: '1rem', width: '1rem' }} />
                  <div className="min-w-0 flex-1 truncate font-mono text-xs">
                    <HighlightFzfChars boldFrom={boldFrom} positions={match.positions} text={path} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
