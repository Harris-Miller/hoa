import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { defaultProjectName } from '@lib/hoa-home';
import {
  agentLaunchTargetLabel,
  moveSessionsAtomFn,
  previewMoveAtomFn,
  previewRelocationAtomFn,
  projectLabel,
  projectRelocationInterruptsWorkAtom,
  relocateProjectAtomFn,
} from '@lib/ui';
import type { MovePreview, MovingSession, Project, RelocationPreview, UnifiedHistoryEntry } from '@lib/ui';
import { Button } from '@lib/ui/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@lib/ui/ui/dialog';
import { Input } from '@lib/ui/ui/input';
import { Label } from '@lib/ui/ui/label';
import { useState } from 'react';
import type { FC, ReactNode } from 'react';

import { CreateSessionDirectoryPicker } from './CreateSessionDirectoryPicker.tsx';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const SAVE_NOTE =
  'Saving records where each session reopens. It does not change what the agent has stored; open sessions keep their current folder until reopened.';

const SessionList: FC<{ readonly sessions: readonly MovingSession[] }> = ({ sessions }) => (
  <ul className="pl-3 text-xs">
    {sessions.map(session => (
      <li key={`${session.launchTarget}:${session.sessionId}`}>
        {session.title ?? 'New Session'} ({agentLaunchTargetLabel(session.launchTarget)})
        {session.honorsReopenCwd ? null : (
          <span className="block text-destructive">
            This agent is not verified to reopen in a different folder, so it may not reopen until restored.
          </span>
        )}
      </li>
    ))}
  </ul>
);

const PreviewDialog: FC<{
  readonly busy: boolean;
  readonly description?: string;
  readonly canSave: boolean;
  readonly children: ReactNode;
  readonly error: string | undefined;
  readonly onClose: () => void;
  readonly onSave: () => void;
  /** The folder picker, nested so that using it is not a press outside this dialog. */
  readonly picker: ReactNode;
  readonly saveLabel: string;
  readonly title: string;
}> = ({ busy, canSave, children, description = SAVE_NOTE, error, onClose, onSave, picker, saveLabel, title }) => (
  <Dialog
    onOpenChange={open => {
      if (!open) onClose();
    }}
    open
  >
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <div className="flex max-h-[50vh] flex-col gap-3 overflow-auto text-sm break-all">{children}</div>
      {error === undefined ? null : (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button onClick={onClose} variant="outline">
          Cancel
        </Button>
        <Button disabled={busy || !canSave} onClick={onSave}>
          {saveLabel}
        </Button>
      </DialogFooter>
      {picker}
    </DialogContent>
  </Dialog>
);

const FolderPicker: FC<{ readonly onClose: () => void; readonly onSelect: (path: string) => void }> = ({
  onClose,
  onSelect,
}) => (
  <CreateSessionDirectoryPicker
    allowWorkspaceFile={false}
    confirmLabel="Choose"
    onClose={onClose}
    onSelectDirectory={onSelect}
  />
);

/** Relocate Project: pick the folder's new location, then save the whole Project. */
export const RelocateProjectDialog: FC<{ readonly onClose: () => void; readonly project: Project }> = ({
  onClose,
  project,
}) => {
  const previewRelocation = useAtomSet(previewRelocationAtomFn, { mode: 'promise' });
  const relocate = useAtomSet(relocateProjectAtomFn, { mode: 'promise' });
  const interruptsWork = useAtomValue(projectRelocationInterruptsWorkAtom(project.id));
  const [preview, setPreview] = useState<RelocationPreview | undefined>();
  const [picking, setPicking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const choose = (path: string) => {
    setPicking(false);
    setError(undefined);
    setBusy(true);
    previewRelocation({ destination: path, projectId: project.id })
      .then(setPreview)
      .catch((cause: unknown) => {
        setError(messageOf(cause));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <PreviewDialog
      busy={busy}
      canSave={saved || preview !== undefined}
      description="Open sessions in this window will reopen in the new folder if their agent supports it."
      error={error}
      onClose={onClose}
      onSave={() => {
        if (saved) {
          onClose();
          return;
        }
        if (preview === undefined) return;
        setBusy(true);
        setError(undefined);
        relocate({ preview })
          .then(({ failed }) => {
            if (failed === 0) {
              onClose();
            } else {
              setSaved(true);
              setError(
                `Project relocated. ${failed} open session(s) could not move to the new folder. Check Session History for details.`,
              );
              setBusy(false);
            }
          })
          .catch((cause: unknown) => {
            setError(messageOf(cause));
            setBusy(false);
          });
      }}
      picker={
        picking ? (
          <FolderPicker
            onClose={() => {
              setPicking(false);
            }}
            onSelect={choose}
          />
        ) : null
      }
      saveLabel={saved ? 'Done' : 'Relocate'}
      title={`Relocate ${projectLabel(project)}`}
    >
      {preview === undefined ? (
        <Button
          onClick={() => {
            setPicking(true);
          }}
          variant="outline"
        >
          Choose new folder…
        </Button>
      ) : (
        <>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt>From</dt>
            <dd>{preview.fromCwd}</dd>
            <dt>To</dt>
            <dd>{preview.cwd}</dd>
          </dl>
          {interruptsWork && !saved ? (
            <p role="alert">Relocating will stop in-flight prompts and subagent activity.</p>
          ) : null}
        </>
      )}
    </PreviewDialog>
  );
};

/** Move sessions: one folder for the whole selection, under a Project the user confirms (or creates in the same save). */
export const MoveSessionsDialog: FC<{
  readonly entries: readonly UnifiedHistoryEntry[];
  readonly onClose: () => void;
  readonly onMoved: () => void;
}> = ({ entries, onClose, onMoved }) => {
  const previewMove = useAtomSet(previewMoveAtomFn, { mode: 'promise' });
  const move = useAtomSet(moveSessionsAtomFn, { mode: 'promise' });
  const [preview, setPreview] = useState<MovePreview | undefined>();
  const [picking, setPicking] = useState(true);
  const [projectId, setProjectId] = useState<string | undefined>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const choose = (path: string) => {
    setBusy(true);
    setError(undefined);
    previewMove({
      destination: path,
      targets: entries.map(({ launchTarget, sessionId }) => ({ launchTarget, sessionId })),
    })
      .then(next => {
        setPreview(next);
        setProjectId(next.candidates.length === 1 ? next.candidates[0]?.id : undefined);
        setName(defaultProjectName(next.root, 'directory'));
      })
      .catch((cause: unknown) => {
        setError(messageOf(cause));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const creating = preview?.candidates.length === 0;

  return (
    <PreviewDialog
      busy={busy}
      canSave={
        preview !== undefined &&
        preview.sessions.length > 0 &&
        (creating ? name.trim() !== '' : projectId !== undefined)
      }
      error={error}
      onClose={onClose}
      onSave={() => {
        if (preview === undefined) return;
        const destination = creating
          ? ({ _tag: 'create', name } as const)
          : projectId === undefined
            ? undefined
            : ({ _tag: 'project', projectId } as const);
        if (destination === undefined) return;
        setBusy(true);
        setError(undefined);
        move({ destination, preview })
          .then(onMoved)
          .catch((cause: unknown) => {
            setError(messageOf(cause));
            setBusy(false);
          });
      }}
      picker={
        picking ? (
          <FolderPicker
            onClose={() => {
              setPicking(false);
            }}
            onSelect={choose}
          />
        ) : null
      }
      saveLabel="Move"
      title="Move sessions"
    >
      <Button
        onClick={() => {
          setPicking(true);
        }}
        variant="outline"
      >
        Choose folder…
      </Button>
      {preview === undefined ? null : (
        <>
          <p>New folder: {preview.cwd}</p>
          {creating ? (
            <div className="flex flex-col gap-1">
              <p>No Project is at {preview.root}. Saving creates one.</p>
              <Label htmlFor="move-sessions-project-name">New Project name</Label>
              <Input
                id="move-sessions-project-name"
                onChange={event => {
                  setName(event.target.value);
                }}
                value={name}
              />
            </div>
          ) : (
            <fieldset className="flex flex-col gap-1">
              <legend>Destination Project at {preview.root}</legend>
              {preview.candidates.map(candidate => (
                <Label htmlFor={`move-to-${candidate.id}`} key={candidate.id}>
                  <input
                    checked={projectId === candidate.id}
                    id={`move-to-${candidate.id}`}
                    name="move-destination"
                    onChange={() => {
                      setProjectId(candidate.id);
                    }}
                    type="radio"
                  />
                  <span>
                    {projectLabel(candidate)}
                    {candidate.additionalDirectories.length === 0
                      ? null
                      : ` (with ${candidate.additionalDirectories.join(', ')})`}
                  </span>
                </Label>
              ))}
            </fieldset>
          )}
          {[...Map.groupBy(preview.sessions, session => session.from)].map(([from, sessions]) => (
            <section key={from}>
              <p>
                {from} → {preview.cwd}
              </p>
              <SessionList sessions={sessions} />
            </section>
          ))}
        </>
      )}
    </PreviewDialog>
  );
};
