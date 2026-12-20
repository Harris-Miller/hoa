import { useAtomValue } from '@effect/atom-react';
import type { SessionSnapshot } from '@lib/ui';
import { sessionCwdAtom, sessionListScopeAtom, workspaceFolderPathsAtom } from '@lib/ui';
import { DeveloperPanelShell } from '@lib/ui/developer-panel';
import type { FC } from 'react';

const WORKSPACE_CWD_TAB = 'workspace-cwd' as const;

export const WorkspaceCwdTab: FC = () => {
  const paths = useAtomValue(workspaceFolderPathsAtom);
  const sessionCwd = useAtomValue(sessionCwdAtom);
  const listScope = useAtomValue(sessionListScopeAtom);

  return (
    <pre className="p-4 font-(family-name:--vscode-editor-font-family,monospace) text-xs break-all whitespace-pre-wrap">
      <div className="mb-1 block text-xs font-bold">Workspace cwd</div>
      {`sessionCwd: ${sessionCwd ?? '(none)'}
listScope: ${JSON.stringify(listScope)}
paths (${paths.length}):
${paths.length === 0 ? '  (empty)' : paths.map(p => `  - ${p}`).join('\n')}`}
    </pre>
  );
};

export const DeveloperPanel: FC<{
  readonly onClose: () => void;
  readonly onCopyError: (error: unknown) => void;
  readonly session?: SessionSnapshot;
}> = ({ onClose, onCopyError, session }) => (
  <DeveloperPanelShell
    extraTabs={[
      {
        content: <WorkspaceCwdTab />,
        id: WORKSPACE_CWD_TAB,
        label: 'Workspace cwd',
      },
    ]}
    onClose={onClose}
    onCopyError={onCopyError}
    session={session}
  />
);
