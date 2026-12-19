import { useAtomValue } from '@effect/atom-react';
import { ArrowRightLeft, FolderOpen, GitFork } from 'lucide-react';
import { useState } from 'react';
import type { FC, ReactNode } from 'react';

import { selectedBackendHarnessCanTakeDirectoriesAtom } from '../../../atoms/backendState.atoms.ts';
import { appOrchestratedAgentsEnabledAtom } from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { virtualSessionAtom } from '../../../atoms/virtualSession.atoms.ts';
import { directoryBasename } from '../../../host/directoryBasename.ts';
import { IconTooltipButton } from '../../IconTooltipButton.tsx';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { ForkDialog } from './ForkDialog.tsx';
import { SessionDirectoriesButton } from './SessionDirectoriesButton.tsx';
import { VirtualDirectoriesButton } from './VirtualDirectoriesButton.tsx';

const CwdLabel: FC = () => {
  const { isVirtual, onClientError, selectedSession } = useSessionChatSurface();
  const virtualSession = useAtomValue(virtualSessionAtom);
  const cwd = isVirtual ? virtualSession?.cwd : selectedSession?.cwd;
  return (
    <div className="inline-flex items-center gap-1.5">
      <FolderOpen aria-hidden className="size-3.5" />
      <span>{cwd === undefined ? 'No project' : directoryBasename(cwd)}</span>
      {isVirtual ? (
        <VirtualDirectoriesButton onClientError={onClientError} />
      ) : (
        <SessionDirectoriesButton onClientError={onClientError} />
      )}
    </div>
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
    <div className="flex items-center gap-2">
      <div className="flex min-w-0 grow items-center">{aboveComposer ?? <CwdLabel />}</div>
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
          <IconTooltipButton
            disabled={!canForkBase}
            icon={GitFork}
            label="Fork"
            onClick={() => {
              if (canTakeDirectories) setForking(true);
              else requestFork()?.catch(onClientError);
            }}
            tooltip={forkUnavailableReason ?? 'Fork this session'}
          />
          {handoffEnabled ? (
            <IconTooltipButton
              disabled={!canHandoffBase}
              icon={ArrowRightLeft}
              label="Handoff"
              onClick={onRequestHandoff}
              tooltip={handoffUnavailableReason ?? 'Hand off to another agent'}
            />
          ) : null}
        </>
      )}
    </div>
  );
};
