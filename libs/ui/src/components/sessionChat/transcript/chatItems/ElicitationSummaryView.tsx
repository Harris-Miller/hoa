import type { FC } from 'react';

import type { ChatItemOf } from './chatItemOf.ts';

/** Row keys: label and value, with a running count so identical rows still get distinct keys. */
const rowKeys = (rows: readonly { readonly label: string; readonly value: string }[]): string[] => {
  const seen = new Map<string, number>();
  return rows.map(row => {
    const base = `${row.label}\u0000${row.value}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return `${base}\u0000${count}`;
  });
};

export const ElicitationSummaryView: FC<{ readonly item: ChatItemOf<'elicitation_summary'> }> = ({ item }) => {
  const keys = rowKeys(item.rows);
  return (
    <li className="py-2">
      <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">You answered</span>
          <span className="wrap-anywhere">{item.message}</span>
        </div>
        {item.rows.map((row, index) => (
          <div className="flex flex-col" key={keys[index]}>
            {row.caption === undefined ? null : <span className="text-xs text-muted-foreground">{row.caption}</span>}
            <span>{row.label}</span>
            <span className="font-semibold wrap-anywhere">{row.value}</span>
            {row.note === undefined ? null : <span className="text-muted-foreground wrap-anywhere">{row.note}</span>}
          </div>
        ))}
      </div>
    </li>
  );
};
