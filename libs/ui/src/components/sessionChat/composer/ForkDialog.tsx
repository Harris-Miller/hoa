import { useAtomValue } from '@effect/atom-react';
import { useState } from 'react';
import type { FC } from 'react';

import { backendHarnessSnapshotAtom } from '../../../atoms/backendState.atoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import { directoriesButtonLabel, resolveSessionDirectories } from '../../../host/sessionDirectories.ts';
import { AdditionalDirectoriesDialog } from '../../AdditionalDirectoriesDialog.tsx';
import { useNestedModal } from '../../useNestedModal.ts';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { ForkDialogView } from './ForkDialogView.tsx';

/** Confirms a Fork and lets the user change the new session's Additional directories first (the source is not changed). */
export const ForkDialog: FC<{ readonly launchTarget: AgentLaunchTarget; readonly onClose: () => void }> = ({
  launchTarget,
  onClose,
}) => {
  const { onClientError, requestFork, selectedSession } = useSessionChatSurface();
  const snapshot = useAtomValue(backendHarnessSnapshotAtom(launchTarget));
  const entry = snapshot.sessionHistory.find(row => row.sessionId === selectedSession?.sessionId);
  const inherited = resolveSessionDirectories(selectedSession, entry).additionalDirectories ?? [];
  const [directories, setDirectories] = useState<readonly string[] | undefined>(undefined);
  const editing = useNestedModal();
  const shown = directories ?? inherited;

  return (
    <>
      <ForkDialogView
        directoriesButtonRef={editing.opener('nested')}
        directoriesLabel={directoriesButtonLabel(shown.length)}
        initialFocus={editing.initialFocus}
        onCancel={onClose}
        onConfirm={() => {
          onClose();
          requestFork(directories)?.catch(onClientError);
        }}
        onEditDirectories={() => {
          editing.show('nested');
        }}
        open={!editing.hidden}
      />
      {editing.hidden ? (
        <AdditionalDirectoriesDialog
          description="Directories the agent may use besides the first folder, for the forked session only. The source session is not changed."
          initial={shown}
          onClose={() => {
            editing.hide();
          }}
          onSave={next => {
            setDirectories([...next]);
          }}
          title="Additional directories"
        />
      ) : null}
    </>
  );
};
