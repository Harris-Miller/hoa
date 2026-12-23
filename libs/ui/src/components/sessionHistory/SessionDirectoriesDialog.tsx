import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { FC } from 'react';

import { backendHarnessSnapshotAtom } from '../../atoms/backendState.atoms.ts';
import { applySessionDirectoriesAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import type { UnifiedHistoryEntry } from '../../host/acpSessionBootstrap.ts';
import { resolveSessionDirectories } from '../../host/sessionDirectories.ts';
import { canApplySessionDirectoriesLive } from '../../host/sessionDirectoriesLive.ts';
import { AdditionalDirectoriesDialog } from '../AdditionalDirectoriesDialog.tsx';

/**
 * A session's directories: its cwd (a moved session's Reopen cwd beside it) and Workspace file, both read-only, and its
 * Additional directories, editable. The edit changes the Tracked session. An open session whose Agent takes directories
 * on resume reloads with them on Save (desktop ADR 0027); any other applies the next time it is activated.
 */
export const SessionDirectoriesDialog: FC<{
  readonly entry: UnifiedHistoryEntry;
  readonly onClientError: (error: unknown) => void;
  readonly onClose: () => void;
}> = ({ entry, onClientError, onClose }) => {
  const snapshot = useAtomValue(backendHarnessSnapshotAtom(entry.launchTarget));
  const setDirectories = useAtomSet(applySessionDirectoriesAtomFn, { mode: 'promise' });
  const session = entry.sessionId in snapshot.sessions ? snapshot.sessions[entry.sessionId] : undefined;
  const live = session !== undefined && canApplySessionDirectoriesLive(snapshot, session);
  const cacheNote = live && session.transcript.items.length > 0;
  const current = resolveSessionDirectories(session, entry);
  const followsFile = entry.workspaceFile !== undefined && entry.directoriesEdited !== true;

  return (
    <AdditionalDirectoriesDialog
      description={`${
        live
          ? `Saving reloads this session with the new directories (close, then resume). Your conversation is kept.${
              cacheNote ? " Reloading may reset the agent's prompt cache, so the next prompt can use more tokens." : ''
            }`
          : 'Changes apply the next time this session is activated.'
      }${followsFile ? ' Once changed, the list no longer follows the workspace file.' : ''}`}
      facts={[
        entry.reopenCwd === undefined
          ? { label: 'Session cwd', value: entry.cwd }
          : { label: 'Reopen cwd', value: `${entry.reopenCwd} (Session cwd: ${entry.cwd})` },
        ...(entry.workspaceFile === undefined ? [] : [{ label: 'Workspace file', value: entry.workspaceFile }]),
      ]}
      initial={current.additionalDirectories ?? []}
      onClose={onClose}
      onSave={directories => {
        setDirectories({
          directories,
          launchTarget: entry.launchTarget,
          sessionId: entry.sessionId,
        }).catch(onClientError);
      }}
      title="Session directories"
    />
  );
};
