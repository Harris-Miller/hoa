import { isUsablePhase } from '@lib/hub/harness/acpSessionBootstrap';
import type { BackendHarnessSnapshot, UnifiedHistoryEntry } from '@lib/hub/harness/acpSessionBootstrap';

export const isSessionHistoryEntryAvailable = (
  entry: UnifiedHistoryEntry,
  phase: BackendHarnessSnapshot['phase'] | undefined,
): boolean => entry.unavailable !== true && phase !== undefined && isUsablePhase(phase);
