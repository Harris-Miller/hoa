import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { sessionKey } from '@lib/orchestration/protocol';
import type { SessionKey } from '@lib/orchestration/protocol';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import { restoreUnknownSendAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { sendAttemptAtom } from '../../../atoms/sharedComposer.ts';
import { hubFeedsAtom, sessionFeed } from '../../../host/hubControl.ts';

export const SendRecovery: FC<{ readonly session: SessionKey }> = ({ session }) => {
  const attempt = useAtomValue(sendAttemptAtom(sessionKey(session)));
  const feed = sessionFeed(useAtomValue(hubFeedsAtom), session);
  const restore = useAtomSet(restoreUnknownSendAtomFn, { mode: 'promise' });
  const [confirm, setConfirm] = useState<number | undefined>(undefined);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  if (attempt?.unknown !== true) return null;

  const apply = async (version: number) => {
    setBusy(true);
    setError(false);
    try {
      setError(!(await restore({ ref: session, version })));
    } catch {
      setError(true);
    } finally {
      setConfirm(undefined);
      setBusy(false);
    }
  };

  const draft = feed?.state?.draft;
  const version = draft?.version ?? 0;
  const newerDraft =
    version !== attempt.version &&
    draft !== undefined &&
    draft !== null &&
    (draft.text.trim() !== '' || draft.attachments.length > 0 || draft.queued !== undefined);
  return (
    <div className="mb-2 space-y-2 rounded-md border px-3 py-2">
      <p className="text-sm text-warning" role="status">
        This prompt may already have been sent.
      </p>
      {attempt.content.draft.trim() === '' ? null : <p className="truncate text-sm">{attempt.content.draft}</p>}
      {attempt.content.attachments.length === 0 ? null : (
        <p className="text-sm text-muted-foreground">{attempt.content.attachments.length} attached images</p>
      )}
      <Button
        disabled={busy || feed?.recovering !== false}
        onClick={() => {
          if (newerDraft) setConfirm(version);
          else apply(version);
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        Restore to Composer
      </Button>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          Could not restore this prompt. Check the current draft and try again.
        </p>
      ) : null}
      <Dialog
        open={confirm !== undefined}
        onOpenChange={open => {
          if (!open) setConfirm(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace the shared draft?</DialogTitle>
            <DialogDescription>
              The attempted prompt will replace the newer draft in every attached window.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setConfirm(undefined);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={busy}
              type="button"
              onClick={() => {
                if (confirm !== undefined) apply(confirm);
              }}
            >
              Restore to Composer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
