import { useAtomValue } from '@effect/atom-react';
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { useMemo } from 'react';

import { unifiedSessionHistoryAtom } from '../../atoms/backendState.atoms.ts';
import { nestHandoffTargetsAtom } from '../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { handoffRowsOf } from '../../host/handoffLineage.ts';
import type { NestedHistoryRow } from '../../host/handoffLineage.ts';

/** `entries` as rows, Handoff targets nested under their source when the User setting is on (availability vs full History). */
export const useHandoffRows = (entries: readonly UnifiedHistoryEntry[]): readonly NestedHistoryRow[] => {
  const nest = useAtomValue(nestHandoffTargetsAtom);
  const all = useAtomValue(unifiedSessionHistoryAtom);
  return useMemo(() => handoffRowsOf(entries, all, nest), [all, entries, nest]);
};
