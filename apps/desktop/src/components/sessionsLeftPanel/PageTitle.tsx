import type { FC } from 'react';

/** The current page's title, shown under the app title in a page's left panel. */
export const PageTitle: FC<{ readonly children: string }> = ({ children }) => (
  <div className="shrink-0 px-4 text-sm font-semibold">{children}</div>
);
