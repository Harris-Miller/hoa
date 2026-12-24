import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { Fzf } from 'fzf';

export const filterSessionHistoryMatches = (entries: readonly UnifiedHistoryEntry[], query: string) => {
  const matches = new Fzf(entries, { selector: entry => entry.title ?? 'New Session' })
    .find(query)
    .map(result => ({ entry: result.item, positions: result.positions }));
  return [
    ...matches.filter(match => match.entry.archived !== true),
    ...matches.filter(match => match.entry.archived === true),
  ];
};
