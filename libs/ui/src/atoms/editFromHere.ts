import {
  composerImageAttachmentFromPath,
  ImageAttachmentRejected,
  isAllowedImageMimeType,
  validateImageAttachments,
} from '@lib/orchestration/harness/composerImageAttachment';
import type { ComposerImageAttachment } from '@lib/orchestration/harness/composerImageAttachment';
import { modifyHarnessSnapshot, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import {
  beginRewind,
  endClientRequest,
  endRewind,
  holdsRewind,
  rewindRefusal,
} from '@lib/orchestration/harness/harnessStateTransitions';
import type { RewindRefusal } from '@lib/orchestration/harness/harnessStateTransitions';
import { parseDataUrlBase64 } from '@lib/orchestration/harness/imageDataUrl';
import { rewindCursorForItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import type { UserMessageImageRef } from '@lib/orchestration/harness/sessionUpdateReducer';
import { recallUserMessageText } from '@lib/orchestration/harness/stripEmbeddedContextBlocks';
/**
 * Edit from here (glossary): Rewind to a user message and put that message back into its Session's Composer.
 *
 * Invariants:
 * - It starts only when the Harness gate would let a Send start, and is checked again right before dispatch.
 * - The Session holds the `rewind` Pending client request, owned by this run, from confirmation to the end, so no Send, Steering, Config
 *   change, Composer edit or second Edit from here starts on it. Other Sessions are unaffected.
 * - Images are recovered, and the list the draft would hold checked against the Composer caps, before the Rewind is dispatched. Images still being
 *   attached wait for the edit to end, so the checked list cannot grow underneath it.
 * - A refused or failed edit leaves the draft and the Queued message as they were.
 * - The draft is written only after a successful Rewind, on the Session it was invoked for.
 */
import { Effect, Option, Schema } from 'effect';
import { Path } from 'effect/Path';
import type { AtomRegistry } from 'effect/reactivity';

import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import {
  appendSessionDraft,
  composerFocusEndAtom,
  mergeRecalledAttachments,
  pendingSessionAttachments,
  unqueueSessionDraft,
} from './composer.atoms.ts';
import { selectedActiveSessionAtom } from './selectedActiveSession.atoms.ts';
import {
  rewindSession,
  SessionRewindCursorUnavailable,
  SessionRewindRunningTurn,
  SessionRewindUnavailable,
} from './sessionLifecycle.ts';

type Registry = AtomRegistry.AtomRegistry;

export type EditFromHereArg = SessionTarget & { readonly cursorId: string; readonly itemId: string };

const refused = (reason: RewindRefusal) =>
  reason === 'running' ? new SessionRewindRunningTurn({}) : new SessionRewindUnavailable({ reason });

/** The message `arg` names, if the cursor the user confirmed is still its Rewind cursor. */
const messageToEdit = (registry: Registry, { cursorId, itemId, launchTarget, sessionId }: EditFromHereArg) => {
  const transcript = registry.get(backendHarnessSnapshotAtom(launchTarget)).sessions[sessionId]?.transcript;
  const found = transcript === undefined ? undefined : rewindCursorForItem(transcript, itemId);
  return found?.cursorId === cursorId ? found.item : undefined;
};

/**
 * A transcript image as a Composer attachment: its inline bytes, else the current bytes of its local file. The
 * transcript's image label is free text, so it never names the attachment or an error (root ADR 0002).
 */
const recoverImage = Effect.fnUntraced(function* (image: UserMessageImageRef, index: number) {
  const position = String(index + 1);
  const unavailable = new ImageAttachmentRejected({ message: `Image ${position} can no longer be recovered` });
  const path = yield* Path;
  const fileUri = image.uri?.startsWith('file://') === true ? image.uri : undefined;
  const file =
    fileUri === undefined
      ? undefined
      : Option.getOrUndefined(
          yield* Schema.decodeUnknownEffect(Schema.URLFromString)(fileUri).pipe(
            Effect.flatMap(url => path.fromFileUrl(url)),
            Effect.option,
          ),
        );
  const dataUrl = image.previewDataUrl ?? (image.uri?.startsWith('data:') === true ? image.uri : undefined);
  if (dataUrl !== undefined) {
    const parsed = parseDataUrlBase64(dataUrl);
    const mimeType = parsed?.mimeType.toLowerCase();
    if (parsed === undefined || mimeType === undefined || !isAllowedImageMimeType(mimeType)) {
      return yield* unavailable;
    }
    const byteLength = yield* Effect.try({ try: () => atob(parsed.data).length, catch: () => unavailable });
    return {
      byteLength,
      id: crypto.randomUUID(),
      mimeType,
      name: file === undefined ? `image-${position}.${mimeType.slice('image/'.length)}` : path.basename(file),
      previewDataUrl: dataUrl,
      ...(file === undefined ? {} : { uri: fileUri }),
    } satisfies ComposerImageAttachment;
  }
  if (file === undefined) {
    return yield* unavailable;
  }
  const attachment = yield* composerImageAttachmentFromPath(file, image.mimeType);
  if (attachment.byteLength === 0) {
    return yield* unavailable;
  }
  return { ...attachment, uri: fileUri };
});

/** `false` when nothing was rewound (no usable Harness, or the Agent answered with a Request error). */
export const editFromHere = Effect.fn('editFromHere')(function* (registry: Registry, arg: EditFromHereArg) {
  const { launchTarget, sessionId } = arg;
  const isSelectedSession = () => {
    const active = registry.get(selectedActiveSessionAtom);
    return (
      registry.get(selectedAtom)?._tag === 'Session' &&
      active?.launchTarget === launchTarget &&
      active.sessionId === sessionId
    );
  };
  if (registry.get(hubSessionModeAtom)) {
    if (!isSelectedSession() || messageToEdit(registry, arg) === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    yield* runHubAction(registry, {
      op: 'rewind',
      input: { launchTarget, sessionId, itemId: arg.itemId, cursorId: arg.cursorId },
    });
    if (isSelectedSession()) registry.set(composerFocusEndAtom, sessionId);
    return true;
  }
  const owner = crypto.randomUUID();
  const refusal = modifyHarnessSnapshot<RewindRefusal | undefined>(registry, launchTarget, current =>
    beginRewind(current, sessionId, owner),
  );
  if (refusal !== undefined) {
    return yield* refused(refusal);
  }
  return yield* Effect.gen(function* () {
    const message = messageToEdit(registry, arg);
    if (message === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    const recalled = {
      attachments: yield* Effect.forEach(message.images ?? [], recoverImage),
      draft: recallUserMessageText(message),
    };
    // Even a text-only recall: unqueueing merges the Queued message's images into the draft's.
    yield* validateImageAttachments(
      mergeRecalledAttachments(pendingSessionAttachments(registry, sessionId), recalled.attachments),
    );
    // Preparing may have waited: the Session, cursor and message content (items are replaced on change) must be unchanged.
    const latest = registry.get(backendHarnessSnapshotAtom(launchTarget));
    if (!holdsRewind(latest, sessionId, owner) || messageToEdit(registry, arg) !== message) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    const unavailable = rewindRefusal(endClientRequest(latest, sessionId), sessionId);
    if (unavailable !== undefined) {
      return yield* refused(unavailable);
    }
    if (!(yield* rewindSession(registry, { ...arg, owner }))) {
      return false;
    }
    // A Queued message must not auto-send into the rewound Session: it goes back into the draft, like on cancel.
    unqueueSessionDraft(registry, sessionId);
    appendSessionDraft(registry, sessionId, recalled);
    if (isSelectedSession()) {
      registry.set(composerFocusEndAtom, sessionId);
    }
    return true;
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        updateHarnessSnapshot(registry, launchTarget, current => endRewind(current, sessionId, owner));
      }),
    ),
  );
});
