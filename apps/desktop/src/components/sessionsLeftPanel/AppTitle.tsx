import type { FC } from 'react';

// Panel widths (px) at which the title grows from "HOA" to "The HOA" to the full name; leaves room for header actions.
// Kept just under LEFT_PANEL_WIDTH so the full name shows at the default width. Needs an `@container` ancestor.
/** The application title shown in the left panel's header: full name, then "The HOA", then "HOA" as the panel narrows. */
export const AppTitle: FC = () => (
  <div className="truncate text-base font-semibold">
    <span className="hidden @min-[390px]:inline">Harness Orchestrating Agents</span>
    <span className="hidden @min-[260px]:inline @min-[390px]:hidden">The HOA</span>
    <span className="@min-[260px]:hidden">HOA</span>
  </div>
);
