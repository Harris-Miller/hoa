import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { sessionKey } from '@lib/orchestration/protocol';
import type { SessionKey } from '@lib/orchestration/protocol';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import { discardUnknownSendAtomFn, restoreUnknownSendAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { failedDraftEditAtom, sendAttemptAtom } from '../../../atoms/sharedComposer.ts';
import type { DraftRecovery, DraftRevision } from '../../../atoms/sharedComposer.ts';
import { hubControlAtom, hubFeedsAtom, sessionFeed } from '../../../host/hubControl.ts';

export const SendRecovery: FC<{ readonly session: SessionKey }> = ({ session }) => {
  const attempt = useAtomValue(sendAttemptAtom(sessionKey(session)));
  const failed = useAtomValue(failedDraftEditAtom(sessionKey(session)));
  const recovery = attempt?.unknown === true ? attempt : failed;
  const feed = sessionFeed(useAtomValue(hubFeedsAtom), session);
  const instance = useAtomValue(hubControlAtom)?.instance;
  const discard = useAtomSet(discardUnknownSendAtomFn);
  const restore = useAtomSet(restoreUnknownSendAtomFn, { mode: 'promise' });
  const [confirm, setConfirm] = useState<{ displayed: DraftRevision; recovery: DraftRecovery } | undefined>(undefined);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  if (recovery === undefined) return null;

  const apply = async (displayed: DraftRevision, expected: DraftRecovery) => {
    setBusy(true);
    setError(false);
    try {
      setError(!(await restore({ ref: session, displayed, recovery: expected })));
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
    (attempt?.unknown !== true || instance !== recovery.instance || version !== recovery.version) &&
    draft !== undefined &&
    draft !== null &&
    (draft.text.trim() !== '' || draft.attachments.length > 0 || draft.queued !== undefined);
  return (
    <div className="mb-2 space-y-2 rounded-md border px-3 py-2">
      <p className="text-sm text-warning" role="status">
        {attempt?.unknown === true
          ? 'This prompt may already have been sent.'
          : recovery.reason === 'send-refused'
            ? 'This prompt could not be sent. You can restore your attempt to the Composer.'
            : 'Your draft edit could not be confirmed.'}
      </p>
      {recovery.content.draft.trim() === '' ? null : <p className="truncate text-sm">{recovery.content.draft}</p>}
      {recovery.content.attachments.length === 0 ? null : (
        <p className="text-sm text-muted-foreground">{recovery.content.attachments.length} attached images</p>
      )}
      <Button
        disabled={busy || instance === undefined || feed?.recovering !== false}
        onClick={() => {
          if (instance === undefined) return;
          const displayed = { instance, version };
          if (newerDraft) setConfirm({ displayed, recovery });
          else apply(displayed, recovery);
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        Restore to Composer
      </Button>
      {attempt?.unknown === true && instance !== undefined && instance !== attempt.instance ? (
        <Button
          className="ml-2"
          disabled={busy}
          onClick={() => {
            discard({ ref: session, attempt });
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          Discard recovery
        </Button>
      ) : null}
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
                if (confirm !== undefined) apply(confirm.displayed, confirm.recovery);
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
