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
