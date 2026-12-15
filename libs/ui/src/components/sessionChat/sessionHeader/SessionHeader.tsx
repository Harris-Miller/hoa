import { useAtomValue } from '@effect/atom-react';
import type { FC } from 'react';

import { cn } from '#ui/hoa/cn';

import { sessionHeaderAtom } from '../../../atoms/sessionHeader.atoms.ts';
import { AgentLaunchTargetIcon } from '../../AgentLaunchTargetIcon.tsx';
import { ConfirmSessionDeleteDialog } from '../../sessionHistory/ConfirmSessionDeleteDialog.tsx';
import { SessionTitleInlineRename } from '../../sessionHistory/SessionTitleInlineRename.tsx';
import { useSessionDeleteRequest } from '../../sessionHistory/useSessionDeleteRequest.ts';
import { useSessionTitleRename } from '../../sessionHistory/useSessionTitleRename.ts';
import { SessionHeaderActions } from './SessionHeaderActions.tsx';

/**
 * Session header for whatever is Selected: launch target icon, Session title (inline rename when it has a History
 * entry), Rename beside the title and the other Session actions as icon buttons at the far end, all hidden while Virtual
 * or while a Subagent view is shown. Renders a fragment: place it in the host's horizontal flex row, between the
 * host's own controls.
 */
export const SessionHeader: FC<{
  /**
   * Runs right before Close, Archive or Delete of the Selected session (never Pin or Rename). Those clear Selected;
   * a host where unset Selected unmounts Chat (VS Code) passes a switch to the Virtual session here.
   */
  readonly onBeforeAction?: () => void;
  readonly onClientError: (error: unknown) => void;
  /** Title text styling only (host typography convention), as Tailwind classes. */
  readonly titleClassName?: string;
}> = ({ onBeforeAction, onClientError, titleClassName }) => {
  const { actionsEntry, entry, launchTarget, title } = useAtomValue(sessionHeaderAtom);
  const rename = useSessionTitleRename(entry?.sessionId);
  const { clearDeleteTarget, deleteTarget, requestDelete } = useSessionDeleteRequest(onClientError, onBeforeAction);

  return (
    <>
      {launchTarget === undefined ? null : <AgentLaunchTargetIcon launchTarget={launchTarget} />}
      {entry === undefined ? (
        <span className={cn('min-w-0 flex-1 truncate', titleClassName)}>{title}</span>
      ) : (
        // With actions the title hugs its text so Rename sits right beside it; the actions' spacer takes the slack.
        <div
          className={cn(
            'flex min-w-0',
            actionsEntry === undefined || rename.titleProps.editing ? 'flex-1' : 'flex-[0_1_auto]',
          )}
        >
          <SessionTitleInlineRename {...rename.titleProps} entry={entry} onClientError={onClientError}>
            <span className={cn('truncate', titleClassName)}>{title}</span>
          </SessionTitleInlineRename>
        </div>
      )}
      {actionsEntry === undefined ? null : (
        <SessionHeaderActions
          editing={rename.titleProps.editing}
          entry={actionsEntry}
          onBeforeAction={onBeforeAction}
          onClientError={onClientError}
          onDeleteRequest={requestDelete}
          onRenameRequest={rename.onRenameRequest}
        />
      )}
      {/* Outside the entry branch: Delete clears Selected (so `entry`) while the dialog is closing. */}
      <ConfirmSessionDeleteDialog
        onBeforeDelete={onBeforeAction}
        onCancel={clearDeleteTarget}
        onClientError={onClientError}
        target={deleteTarget}
      />
    </>
  );
};
