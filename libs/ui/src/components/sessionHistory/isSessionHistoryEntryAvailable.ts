import { isUsablePhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { BackendHarnessSnapshot, UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';

export const isSessionHistoryEntryAvailable = (
  entry: UnifiedHistoryEntry,
  phase: BackendHarnessSnapshot['phase'] | undefined,
): boolean => entry.unavailable !== true && phase !== undefined && isUsablePhase(phase);
