import { isFiniteNumberArray } from '@lib/ui';

/** One key for the left panel shared by the Sessions Page and Workstreams Page: width and open state. */
export const PAGES_LAYOUT_KEY = 'pages-layout';

export type PagesLayout = {
  readonly horizontalSizes?: readonly number[];
  readonly leftPanelOpen: boolean;
};

export const parsePagesLayout = (raw: Record<string, unknown>): PagesLayout => ({
  horizontalSizes: isFiniteNumberArray(raw.horizontalSizes, 2) ? raw.horizontalSizes : undefined,
  leftPanelOpen: typeof raw.leftPanelOpen === 'boolean' ? raw.leftPanelOpen : true,
});

export const pageOfPathname = (pathname: string): 'sessions' | 'workstreams' =>
  pathname === '/workstreams' || pathname.startsWith('/workstreams/') ? 'workstreams' : 'sessions';

export const LEFT_PANE_MIN_SIZE = 280;

/** A collapsed left pane reports a width below its min size; never store that as the shared width. */
export const shouldPersistSizes = (sizes: readonly number[], leftPanelOpen: boolean): boolean =>
  leftPanelOpen && (sizes[0] ?? 0) >= LEFT_PANE_MIN_SIZE;
