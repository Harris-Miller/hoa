/**
 * Edit from here (glossary): Rewind to a user message and put that message back into its Session's Composer.
 *
 * Invariants:
 * - The Session holds the `rewind` Pending client request from confirmation to the end, so no Send, Steering, Config
 *   change, Composer edit or second Edit from here starts on it. Other Sessions are unaffected.
 * - Images are recovered and checked against the Composer caps before the Rewind is dispatched.
 * - The draft is written only after a successful Rewind, on the Session it was invoked for.
 */
import { Effect } from 'effect';
import { Path } from 'effect/Path';
import type { AtomRegistry } from 'effect/reactivity';

import { recallPromptText } from '../components/sessionChat/transcript/markdown/stripEmbeddedContextBlocks.ts';
import {
  appendUniqueComposerAttachments,
  composerImageAttachmentFromPath,
  ImageAttachmentRejected,
  validateImageAttachments,
} from '../host/composerImageAttachment.ts';
import type { ComposerImageAttachment } from '../host/composerImageAttachment.ts';
import { endClientRequest } from '../host/harnessStateTransitions.ts';
import { parseDataUrlBase64 } from '../host/imageDataUrl.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { rewindCursorForUserMessage } from '../host/sessionUpdateReducer.ts';
import type { UserMessageImageRef } from '../host/sessionUpdateReducer.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import {
  appendSessionDraft,
  composerFocusEndAtom,
  sessionDraftAttachments,
  unqueueSessionDraft,
} from './composer.atoms.ts';
import { modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { rewindSession, SessionRewindCursorUnavailable, SessionRewindRunningTurn } from './sessionLifecycle.ts';

type Registry = AtomRegistry.AtomRegistry;

export type EditFromHereArg = SessionTarget & { readonly cursorId: string; readonly itemId: string };

/** The message `arg` names, if the cursor the user confirmed is still its Rewind cursor. */
const messageToEdit = (registry: Registry, { cursorId, itemId, launchTarget, sessionId }: EditFromHereArg) => {
  const transcript = registry.get(backendHarnessSnapshotAtom(launchTarget)).sessions[sessionId]?.transcript;
  const index = transcript?.items.findIndex(item => item.id === itemId) ?? -1;
  const item = transcript?.items[index];
  return transcript !== undefined &&
    item?.kind === 'user_message' &&
    rewindCursorForUserMessage(transcript, index) === cursorId
    ? item
    : undefined;
};

/** A transcript image as a Composer attachment: its inline bytes, else the current bytes of its local file. */
const recoverImage = Effect.fnUntraced(function* (image: UserMessageImageRef, index: number) {
  const name = image.name ?? `Image ${String(index + 1)}`;
  const unavailable = new ImageAttachmentRejected({ message: `${name} can no longer be recovered` });
  const fileUri = image.uri?.startsWith('file://') === true ? image.uri : undefined;
  const dataUrl = image.previewDataUrl ?? (image.uri?.startsWith('data:') === true ? image.uri : undefined);
  if (dataUrl !== undefined) {
    const parsed = parseDataUrlBase64(dataUrl);
    if (parsed === undefined) {
      return yield* unavailable;
    }
    const byteLength = yield* Effect.try({ try: () => atob(parsed.data).length, catch: () => unavailable });
    return {
      byteLength,
      id: crypto.randomUUID(),
      mimeType: parsed.mimeType.toLowerCase(),
      name,
      previewDataUrl: dataUrl,
      ...(fileUri === undefined ? {} : { uri: fileUri }),
    } satisfies ComposerImageAttachment;
  }
  if (fileUri === undefined) {
    return yield* unavailable;
  }
  const path = yield* Path;
  const file = yield* path.fromFileUrl(new URL(fileUri)).pipe(Effect.mapError(() => unavailable));
  const attachment = yield* composerImageAttachmentFromPath(file);
  return { ...attachment, name, uri: fileUri };
});

/** `false` when nothing was rewound (no usable Harness, or the Agent answered with a Request error). */
export const editFromHere = Effect.fn('editFromHere')(function* (registry: Registry, arg: EditFromHereArg) {
  const { launchTarget, sessionId } = arg;
  const sessionNow = () => registry.get(backendHarnessSnapshotAtom(launchTarget)).sessions[sessionId];
  const begun = modifyHarnessSnapshot(registry, launchTarget, current => {
    const session = current.sessions[sessionId];
    return session?.status === 'active' && session.pendingClientRequest === undefined
      ? [
          true,
          {
            ...current,
            sessions: { ...current.sessions, [sessionId]: { ...session, pendingClientRequest: 'rewind' as const } },
          },
        ]
      : [false, current];
  });
  if (!begun) {
    return yield* new SessionRewindRunningTurn({});
  }
  return yield* Effect.gen(function* () {
    // A Queued message must not auto-send into the rewound Session: it goes back into the draft, like on cancel.
    unqueueSessionDraft(registry, sessionId);
    const message = messageToEdit(registry, arg);
    if (message === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    const recalled = {
      attachments: yield* Effect.forEach(message.images ?? [], recoverImage),
      draft: recallPromptText(message.text),
    };
    if (recalled.attachments.length > 0) {
      yield* validateImageAttachments(
        appendUniqueComposerAttachments(sessionDraftAttachments(registry, sessionId), recalled.attachments),
      );
    }
    // Preparing may have waited: the Session, message and cursor must still be the confirmed ones.
    if (sessionNow()?.pendingClientRequest !== 'rewind' || messageToEdit(registry, arg) === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    if (!(yield* rewindSession(registry, arg))) {
      return false;
    }
    appendSessionDraft(registry, sessionId, recalled);
    const selected = registry.get(selectedAtom);
    if (selected?._tag === 'Session' && selected.sessionId === sessionId) {
      registry.set(composerFocusEndAtom, sessionId);
    }
    return true;
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        updateHarnessSnapshot(registry, launchTarget, current =>
          current.sessions[sessionId]?.pendingClientRequest === 'rewind'
            ? endClientRequest(current, sessionId)
            : current,
        );
      }),
    ),
  );
});
