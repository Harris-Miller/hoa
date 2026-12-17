import type { FC } from 'react';

import type { ChatItemOf } from './chatItemOf.ts';

export const ElicitationSummaryView: FC<{ readonly item: ChatItemOf<'elicitation_summary'> }> = ({ item }) => (
  <li className="py-2">
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">You answered</span>
        <span className="wrap-anywhere">{item.message}</span>
      </div>
      {item.rows.map(row => (
        <div className="flex flex-col" key={`${row.label}-${row.value}`}>
          {row.caption === undefined ? null : <span className="text-xs text-muted-foreground">{row.caption}</span>}
          <span>{row.label}</span>
          <span className="font-semibold wrap-anywhere">{row.value}</span>
          {row.note === undefined ? null : <span className="text-muted-foreground wrap-anywhere">{row.note}</span>}
        </div>
      ))}
    </div>
  </li>
);
