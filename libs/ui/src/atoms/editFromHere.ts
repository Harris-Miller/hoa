/**
 * Edit from here (glossary): Rewind to a user message and put that message back into its Session's Composer.
 *
 * Invariants:
 * - The Session holds the `rewind` Pending client request from confirmation to the end, so no Send, Steering, Config
 *   change, Composer edit or second Edit from here starts on it. Other Sessions are unaffected.
 * - Images are recovered and checked against the Composer caps before the Rewind is dispatched. Images still being
 *   attached wait for the edit to end, so the checked list cannot grow underneath it.
 * - A refused or failed edit leaves the draft and the Queued message as they were.
 * - The draft is written only after a successful Rewind, on the Session it was invoked for.
 */
import { Effect, Option, Schema } from 'effect';
import { Path } from 'effect/Path';
import type { AtomRegistry } from 'effect/reactivity';

import { recallPromptText } from '../components/sessionChat/transcript/markdown/stripEmbeddedContextBlocks.ts';
import {
  appendUniqueComposerAttachments,
  composerImageAttachmentFromPath,
  ImageAttachmentRejected,
  isAllowedImageMimeType,
  validateImageAttachments,
} from '../host/composerImageAttachment.ts';
import type { ComposerImageAttachment } from '../host/composerImageAttachment.ts';
import { endClientRequest } from '../host/harnessStateTransitions.ts';
import { parseDataUrlBase64 } from '../host/imageDataUrl.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { rewindCursorForItem } from '../host/sessionUpdateReducer.ts';
import type { UserMessageImageRef } from '../host/sessionUpdateReducer.ts';
import { hasWorkingSubagent } from '../host/subagent.ts';
import { opensSubagentReport } from '../host/subagentResult.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import {
  appendSessionDraft,
  composerFocusEndAtom,
  pendingSessionAttachments,
  unqueueSessionDraft,
} from './composer.atoms.ts';
import { modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import {
  rewindSession,
  SessionRewindCursorUnavailable,
  SessionRewindRunningTurn,
  SessionRewindUnavailable,
} from './sessionLifecycle.ts';

type Registry = AtomRegistry.AtomRegistry;

export type EditFromHereArg = SessionTarget & { readonly cursorId: string; readonly itemId: string };

type Refusal = SessionRewindRunningTurn | SessionRewindUnavailable | undefined;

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
  const attachment = yield* composerImageAttachmentFromPath(file);
  if (attachment.byteLength === 0) {
    return yield* unavailable;
  }
  return { ...attachment, uri: fileUri };
});

/** `false` when nothing was rewound (no usable Harness, or the Agent answered with a Request error). */
export const editFromHere = Effect.fn('editFromHere')(function* (registry: Registry, arg: EditFromHereArg) {
  const { launchTarget, sessionId } = arg;
  const sessionNow = () => registry.get(backendHarnessSnapshotAtom(launchTarget)).sessions[sessionId];
  const refusal = modifyHarnessSnapshot<Refusal>(registry, launchTarget, current => {
    const session = current.sessions[sessionId];
    if (session?.status !== 'active') {
      return [new SessionRewindUnavailable({ reason: 'inactive' }), current];
    }
    if (session.pendingClientRequest === 'prompt' || hasWorkingSubagent(current.subagents, sessionId)) {
      return [new SessionRewindRunningTurn({}), current];
    }
    if (session.pendingClientRequest !== undefined) {
      return [new SessionRewindUnavailable({ reason: session.pendingClientRequest }), current];
    }
    return [
      undefined,
      {
        ...current,
        sessions: { ...current.sessions, [sessionId]: { ...session, pendingClientRequest: 'rewind' as const } },
      },
    ];
  });
  if (refusal !== undefined) {
    return yield* refusal;
  }
  return yield* Effect.gen(function* () {
    const message = messageToEdit(registry, arg);
    if (message === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    const recalled = {
      attachments: yield* Effect.forEach(message.images ?? [], recoverImage),
      // A prompt sent from this webview is exactly what was typed; only a replayed one carries generated context.
      draft:
        (message.startedAt !== undefined || message.steering === true) && !opensSubagentReport(message.text)
          ? message.text
          : recallPromptText(message.text),
    };
    if (recalled.attachments.length > 0) {
      yield* validateImageAttachments(
        appendUniqueComposerAttachments(pendingSessionAttachments(registry, sessionId), recalled.attachments),
      );
    }
    // Preparing may have waited: the Session, message and cursor must still be the confirmed ones.
    if (sessionNow()?.pendingClientRequest !== 'rewind' || messageToEdit(registry, arg) === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    if (!(yield* rewindSession(registry, arg))) {
      return false;
    }
    // A Queued message must not auto-send into the rewound Session: it goes back into the draft, like on cancel.
    unqueueSessionDraft(registry, sessionId);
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
