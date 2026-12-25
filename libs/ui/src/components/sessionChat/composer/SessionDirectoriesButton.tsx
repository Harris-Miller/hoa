import { useAtomValue } from '@effect/atom-react';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { directoriesButtonLabel } from '@lib/orchestration/harness/sessionDirectories';
import { useState } from 'react';
import type { FC } from 'react';

import {
  backendHarnessSnapshotAtom,
  selectedSessionAtom,
  selectedSessionLaunchTargetAtom,
} from '../../../atoms/backendState.atoms.ts';
import {
  selectedSessionDirectoriesBusyReasonAtom,
  selectedSessionDirectoryCountAtom,
} from '../../../atoms/cwdStrip.atoms.ts';
import { useDirectoryPicker } from '../../DirectoryPickerContext.tsx';
import { SessionDirectoriesDialog } from '../../sessionHistory/SessionDirectoriesDialog.tsx';
import { DirectoriesCountButton } from './DirectoriesCountButton.tsx';

const OpenDialogFor: FC<{
  readonly launchTarget: AgentLaunchTarget;
  readonly onClientError: (error: unknown) => void;
  readonly onClose: () => void;
  readonly sessionId: string | undefined;
}> = ({ launchTarget, onClientError, onClose, sessionId }) => {
  const snapshot = useAtomValue(backendHarnessSnapshotAtom(launchTarget));
  const entry = snapshot.sessionHistory.find(row => row.sessionId === sessionId);
  if (entry === undefined) return null;
  return (
    <SessionDirectoriesDialog entry={{ ...entry, launchTarget }} onClientError={onClientError} onClose={onClose} />
  );
};

/** The open dialog reads the snapshot; mounted only while open, so Subagent chunks never re-render the strip. */
const OpenDialog: FC<{ readonly onClientError: (error: unknown) => void; readonly onClose: () => void }> = ({
  onClientError,
  onClose,
}) => {
  const session = useAtomValue(selectedSessionAtom);
  const launchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  if (launchTarget === undefined) return null;
  return (
    <OpenDialogFor
      launchTarget={launchTarget}
      onClientError={onClientError}
      onClose={onClose}
      sessionId={session?.sessionId}
    />
  );
};

/**
 * The selected session's Additional directories: always on the Composer strip, also after the first prompt. Disabled with
 * a reason while the session is busy (a prompt, approval, question or subagent); editing then would reload it.
 */
export const SessionDirectoriesButton: FC<{ readonly onClientError: (error: unknown) => void }> = ({
  onClientError,
}) => {
  const count = useAtomValue(selectedSessionDirectoryCountAtom);
  const busyReason = useAtomValue(selectedSessionDirectoriesBusyReasonAtom);
  const picker = useDirectoryPicker();
  const [open, setOpen] = useState(false);
  if (count === undefined) return null;
  // Without a picker the editor can only remove: nothing to offer while there is nothing to remove.
  const nothingToDo = picker === undefined && count === 0 ? 'This host cannot add directories' : undefined;
  const disabledReason = busyReason ?? nothingToDo;

  return (
    <>
      <DirectoriesCountButton
        {...(disabledReason === undefined ? {} : { disabledReason })}
        label={directoriesButtonLabel(count)}
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? (
        <OpenDialog
          onClientError={onClientError}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
};
