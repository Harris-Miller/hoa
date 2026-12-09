import { useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import { ArrowRightLeft, FolderOpen, GitFork } from 'lucide-react';
import { useState } from 'react';
import type { FC, ReactNode } from 'react';

import { selectedBackendHarnessCanTakeDirectoriesAtom } from '../../../atoms/backendState.atoms.ts';
import { appOrchestratedAgentsEnabledAtom } from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { virtualSessionAtom } from '../../../atoms/virtualSession.atoms.ts';
import { directoryBasename } from '../../../host/directoryBasename.ts';
import { LucideMuiIcon } from '../../LucideMuiIcon.tsx';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { ForkDialog } from './ForkDialog.tsx';
import { SessionDirectoriesButton } from './SessionDirectoriesButton.tsx';
import { VirtualDirectoriesButton } from './VirtualDirectoriesButton.tsx';

const CwdLabel: FC = () => {
  const { isVirtual, onClientError, selectedSession } = useSessionChatSurface();
  const virtualSession = useAtomValue(virtualSessionAtom);
  const cwd = isVirtual ? virtualSession?.cwd : selectedSession?.cwd;
  return (
    <Box sx={{ alignItems: 'center', display: 'inline-flex', gap: 0.75 }}>
      <LucideMuiIcon icon={FolderOpen} sx={{ fontSize: 14 }} />
      <span>{cwd === undefined ? 'No project' : directoryBasename(cwd)}</span>
      {isVirtual ? (
        <VirtualDirectoriesButton onClientError={onClientError} />
      ) : (
        <SessionDirectoriesButton onClientError={onClientError} />
      )}
    </Box>
  );
};

/**
 * The strip above the Composer: the host's `aboveComposer` (desktop cwd picker) or a read-only cwd label on the left,
 * Fork and Handoff icon buttons pinned right. Always rendered so the layout is stable. Unavailable actions are
 * disabled with a tooltip reason; both are hidden for a Virtual session (nothing to fork).
 */
export const SessionActionsStrip: FC<{
  readonly aboveComposer?: ReactNode;
  readonly onRequestHandoff: () => void;
}> = ({ aboveComposer, onRequestHandoff }) => {
  const {
    canForkBase,
    canHandoffBase,
    forkUnavailableReason,
    handoffUnavailableReason,
    isVirtual,
    onClientError,
    requestFork,
    selectedLaunchTarget,
  } = useSessionChatSurface();
  const canTakeDirectories = useAtomValue(selectedBackendHarnessCanTakeDirectoriesAtom);
  const [forking, setForking] = useState(false);
  const handoffEnabled = useAtomValue(appOrchestratedAgentsEnabledAtom);

  return (
    <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
      <Box sx={{ alignItems: 'center', display: 'flex', flexGrow: 1, minWidth: 0 }}>
        {aboveComposer ?? <CwdLabel />}
      </Box>
      {isVirtual ? null : (
        <>
          {forking && selectedLaunchTarget !== undefined ? (
            <ForkDialog
              launchTarget={selectedLaunchTarget}
              onClose={() => {
                setForking(false);
              }}
            />
          ) : null}
          <Tooltip title={forkUnavailableReason ?? 'Fork this session'}>
            <span>
              <IconButton
                aria-label="Fork"
                disabled={!canForkBase}
                onClick={() => {
                  if (canTakeDirectories) setForking(true);
                  else requestFork()?.catch(onClientError);
                }}
                size="small"
              >
                <LucideMuiIcon icon={GitFork} sx={{ fontSize: 16 }} />
              </IconButton>
            </span>
          </Tooltip>
          {handoffEnabled ? (
            <Tooltip title={handoffUnavailableReason ?? 'Hand off to another agent'}>
              <span>
                <IconButton aria-label="Handoff" disabled={!canHandoffBase} onClick={onRequestHandoff} size="small">
                  <LucideMuiIcon icon={ArrowRightLeft} sx={{ fontSize: 16 }} />
                </IconButton>
              </span>
            </Tooltip>
          ) : null}
        </>
      )}
    </Box>
  );
};
