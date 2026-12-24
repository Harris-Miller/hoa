import { useAtomValue } from '@effect/atom-react';
import { ArrowRightLeft, FolderOpen } from 'lucide-react';
import type { FC, ReactNode } from 'react';

import { appOrchestratedAgentsEnabledAtom } from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { virtualSessionAtom } from '../../../atoms/virtualSession.atoms.ts';
import { directoryBasename } from '../../../host/directoryBasename.ts';
import { IconTooltipButton } from '../../IconTooltipButton.tsx';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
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
 * a Handoff icon button pinned right. Always rendered so the layout is stable. Handoff is disabled with a tooltip
 * reason when unavailable and hidden for a Virtual session. Fork lives in the message footer.
 */
export const SessionActionsStrip: FC<{
  readonly aboveComposer?: ReactNode;
  readonly onRequestHandoff: () => void;
}> = ({ aboveComposer, onRequestHandoff }) => {
  const { canHandoffBase, handoffUnavailableReason, isVirtual } = useSessionChatSurface();
  const handoffEnabled = useAtomValue(appOrchestratedAgentsEnabledAtom);

  return (
    <div className="flex items-center gap-2">
      <div className="flex min-w-0 grow items-center">{aboveComposer ?? <CwdLabel />}</div>
      {isVirtual || !handoffEnabled ? null : (
        <IconTooltipButton
          disabled={!canHandoffBase}
          icon={ArrowRightLeft}
          label="Handoff"
          onClick={onRequestHandoff}
          tooltip={handoffUnavailableReason ?? 'Hand off to another agent'}
        />
      )}
    </div>
  );
};
