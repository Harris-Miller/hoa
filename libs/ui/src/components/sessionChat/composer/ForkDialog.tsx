import { useAtomValue } from '@effect/atom-react';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ForkPoint } from '@lib/orchestration/harness/forkPoint';
import { directoriesButtonLabel, resolveSessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
import { useState } from 'react';
import type { FC } from 'react';

import { backendHarnessSnapshotAtom } from '../../../atoms/backendState.atoms.ts';
import { AdditionalDirectoriesDialog } from '../../AdditionalDirectoriesDialog.tsx';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { ForkDialogView } from './ForkDialogView.tsx';

/** Confirms a Fork and lets the user change the new session's Additional directories first (the source is not changed). */
export const ForkDialog: FC<{
  /** Fork at this agent message instead of the whole session. */
  readonly atMessage?: ForkPoint;
  readonly launchTarget: AgentLaunchTarget;
  readonly onClose: () => void;
}> = ({ atMessage, launchTarget, onClose }) => {
  const { onClientError, requestFork, selectedSession } = useSessionChatSurface();
  const snapshot = useAtomValue(backendHarnessSnapshotAtom(launchTarget));
  const entry = snapshot.sessionHistory.find(row => row.sessionId === selectedSession?.sessionId);
  const inherited = resolveSessionDirectories(selectedSession, entry).additionalDirectories ?? [];
  const [directories, setDirectories] = useState<readonly string[] | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const shown = directories ?? inherited;

  return (
    <ForkDialogView
      directoriesLabel={directoriesButtonLabel(shown.length)}
      onCancel={onClose}
      onConfirm={() => {
        onClose();
        requestFork(directories, atMessage)?.catch(onClientError);
      }}
      onEditDirectories={() => {
        setEditing(true);
      }}
    >
      {editing ? (
        <AdditionalDirectoriesDialog
          description="Directories the agent may use besides the first folder, for the forked session only. The source session is not changed."
          initial={shown}
          onClose={() => {
            setEditing(false);
          }}
          onSave={next => {
            setDirectories([...next]);
          }}
          title="Additional directories"
        />
      ) : null}
    </ForkDialogView>
  );
};
