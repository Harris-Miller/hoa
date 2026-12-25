/** Shared Composer commands. Runs transitions through the Harness writer and image/ACP work in Hub scope. */
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SharedComposerDraft } from '@lib/orchestration/harness/acpSessionBootstrap';
import {
  IMAGE_ATTACH_MAX_BYTES_PER,
  IMAGE_ATTACH_MAX_BYTES_TOTAL,
  IMAGE_ATTACH_MAX_COUNT,
  ImageAttachmentRejected,
  imageAttachmentsRejection,
  imageCountRejection,
  imageSizeRejection,
  isAllowedImageMimeType,
} from '@lib/orchestration/harness/composerImageAttachment';
import type { ComposerImageAttachment } from '@lib/orchestration/harness/composerImageAttachment';
import {
  backendHarnessSnapshotAtom,
  committedHarnessSnapshot,
  modifyHarnessSnapshot,
} from '@lib/orchestration/harness/harnessSnapshot';
import {
  beginRewind,
  endRewind,
  holdsRewind,
  sessionTurnAction,
  setSessionDraft,
} from '@lib/orchestration/harness/harnessStateTransitions';
import { parseDataUrlBase64 } from '@lib/orchestration/harness/imageDataUrl';
import {
  awaitTurnEnd,
  ComposerActionUnavailable,
  hasAcceptedSend,
  SharedDraftUnavailable,
  SteerFallbackTurnFailed,
} from '@lib/orchestration/harness/promptTurn';
import { rewindCursorForItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import { recallUserMessageText } from '@lib/orchestration/harness/stripEmbeddedContextBlocks';
import { sessionKey } from '@lib/orchestration/protocol';
import type { CommandResult, InlineImage, SessionCommand, SessionKey } from '@lib/orchestration/protocol';
import { Deferred, Effect, Option, Schema } from 'effect';
import type { Clock } from 'effect';
import type { FileSystem } from 'effect/FileSystem';

import type { HubHarness } from '../harness.ts';

type ComposerCommand = Extract<
  SessionCommand,
  {
    readonly op:
      | 'cancel'
      | 'editQueued'
      | 'getImage'
      | 'queue'
      | 'replaceDraft'
      | 'rewind'
      | 'send'
      | 'steer'
      | 'uploadImage';
  }
>;

type TurnHooks = {
  readonly accept: (ref: SessionKey) => void;
  readonly canDispatchQueued: (ref: SessionKey) => boolean;
  readonly canDispatch: (ref: SessionKey) => boolean;
};

export type CommandReply = (
  status: CommandResult['status'],
  details?: Omit<CommandResult, 'commandId' | 'status' | 'type'>,
) => void;

export const makeComposerCommands = (
  harness: Pick<HubHarness, 'registry' | 'cancel' | 'rewind' | 'sendDraft' | 'steerDraft'>,
  fork: (effect: Effect.Effect<void>) => unknown,
  awaitQueuedDispatch: (ref: SessionKey, canDispatch: TurnHooks['canDispatchQueued']) => Effect.Effect<boolean>,
  clock: Clock.Clock,
  fs: FileSystem,
) => {
  type StoredImage = {
    readonly wire: InlineImage;
    readonly attachment: ComposerImageAttachment;
    readonly uploadedAt: number;
  };
  type SessionImages = {
    readonly ref: SessionKey;
    readonly stored: Map<string, StoredImage>;
    readonly pinned: Set<SharedComposerDraft['attachments']>;
  };
  const images = new Map<string, SessionImages>();
  const imageCache = (ref: SessionKey): SessionImages => {
    const key = sessionKey(ref);
    const existing = images.get(key);
    if (existing !== undefined) return existing;
    const cache: SessionImages = { ref, stored: new Map(), pinned: new Set() };
    images.set(key, cache);
    return cache;
  };
  const pendingUploadLimit = 128 * 1024 * 1024;
  const pruneSessionImages = ({ ref, stored, pinned }: SessionImages, now: number): number => {
    const draft = harness.registry.get(backendHarnessSnapshotAtom(ref.launchTarget)).drafts?.[ref.sessionId];
    const retained = new Set(
      [...(draft?.attachments ?? []), ...(draft?.queued?.attachments ?? []), ...[...pinned].flat()].map(
        item => item.id,
      ),
    );
    let pendingBytes = 0;
    for (const [id, { attachment, uploadedAt }] of stored) {
      if (!retained.has(id)) {
        // Uploaded IDs may reach a draft in a later command. Keep a short grace period for that gap.
        if (uploadedAt < now - 60_000) stored.delete(id);
        else pendingBytes += attachment.byteLength;
      }
    }
    return pendingBytes;
  };
  const pruneImages = (): void => {
    const now = clock.currentTimeMillisUnsafe();
    for (const [key, cache] of images) {
      pruneSessionImages(cache, now);
      if (cache.stored.size === 0 && cache.pinned.size === 0) images.delete(key);
    }
  };
  const dispatchers = new Map<string, Deferred.Deferred<undefined>>();
  const stopWaitingToDispatch = (ref: SessionKey): void => {
    const key = sessionKey(ref);
    const dispatcher = dispatchers.get(key);
    if (dispatcher === undefined) return;
    dispatchers.delete(key);
    Deferred.doneUnsafe(dispatcher, Effect.succeed(undefined));
  };
  const attachmentData = (ref: SessionKey): ReadonlyMap<string, ComposerImageAttachment> =>
    new Map([...(images.get(sessionKey(ref))?.stored ?? [])].map(([id, image]) => [id, image.attachment]));
  const uploadImage = (ref: SessionKey, image: InlineImage): boolean => {
    const existing = images.get(sessionKey(ref))?.stored.get(image.id);
    if (existing !== undefined) {
      const { wire } = existing;
      if (wire.data !== image.data || wire.mimeType !== image.mimeType || wire.name !== image.name) return false;
      imageCache(ref).stored.set(image.id, { ...existing, uploadedAt: clock.currentTimeMillisUnsafe() });
      return true;
    }
    const cache = imageCache(ref);
    const bytes = Schema.decodeUnknownOption(Schema.Uint8ArrayFromBase64)(image.data);
    if (
      bytes._tag === 'None' ||
      bytes.value.length === 0 ||
      bytes.value.length > IMAGE_ATTACH_MAX_BYTES_PER ||
      !isAllowedImageMimeType(image.mimeType)
    ) {
      return false;
    }
    const now = clock.currentTimeMillisUnsafe();
    if (pruneSessionImages(cache, now) + bytes.value.length > pendingUploadLimit) return false;
    const { id, mimeType, name, data } = image;
    cache.stored.set(id, {
      attachment: {
        byteLength: bytes.value.length,
        id,
        mimeType,
        name,
        previewDataUrl: `data:${mimeType};base64,${data}`,
      },
      uploadedAt: now,
      wire: image,
    });
    return true;
  };
  const deleteImages = (ref: SessionKey) => {
    images.delete(sessionKey(ref));
  };

  const mergeDrafts = (
    first: Pick<SharedComposerDraft, 'attachments' | 'text'>,
    next: Pick<SharedComposerDraft, 'attachments' | 'text'>,
  ) => ({
    attachments: [...first.attachments, ...next.attachments],
    text: [first.text, next.text].filter(text => text !== '').join('\n'),
  });

  const restoreQueue = (
    { launchTarget, sessionId }: SessionKey,
    version?: number,
    error?: SharedComposerDraft['error'],
  ): void => {
    modifyHarnessSnapshot(harness.registry, launchTarget, current => {
      const draft = current.drafts?.[sessionId];
      const queued = draft?.queued;
      if (draft === undefined || queued === undefined || (version !== undefined && queued.version !== version)) {
        return [undefined, current];
      }
      return [
        undefined,
        setSessionDraft(current, sessionId, {
          ...mergeDrafts(queued, draft),
          editFloor: draft.version + 1,
          error,
          queued: undefined,
        }),
      ];
    });
  };

  const dispatchQueued = Effect.fnUntraced(function* (
    commandId: string,
    ref: SessionKey,
    hooks: TurnHooks,
    token: Deferred.Deferred<undefined>,
  ) {
    const { launchTarget, sessionId } = ref;
    const key = sessionKey(ref);
    const currentQueue = () => committedHarnessSnapshot(harness.registry, launchTarget).drafts?.[sessionId]?.queued;
    const stopped = Deferred.await(token);
    yield* Effect.raceFirst(awaitTurnEnd(harness.registry, launchTarget, sessionId), stopped);
    const ready = Effect.raceFirst(awaitQueuedDispatch(ref, hooks.canDispatchQueued), stopped.pipe(Effect.as(false)));
    while (dispatchers.get(key) === token && (yield* ready)) {
      const queued = currentQueue();
      if (queued === undefined || dispatchers.get(key) !== token) return;
      let blockedAtAdmission = false;
      const exit = yield* harness
        .sendDraft(
          {
            ...ref,
            acceptance: { commandId, draftVersion: queued.version },
            canBegin: () => {
              blockedAtAdmission = !hooks.canDispatchQueued(ref);
              return dispatchers.get(key) === token && !blockedAtAdmission;
            },
            fromQueue: true,
            onAccepted: Effect.sync(() => {
              if (dispatchers.get(key) === token) dispatchers.delete(key);
              hooks.accept(ref);
            }),
            text: queued.text,
          },
          queued.attachments,
          attachmentData(ref),
        )
        .pipe(Effect.result);
      if (exit._tag === 'Success') return;
      if (dispatchers.get(key) !== token) return;
      if (currentQueue() === queued && !blockedAtAdmission && hooks.canDispatchQueued(ref)) {
        restoreQueue(
          ref,
          queued.version,
          exit.failure instanceof ImageAttachmentRejected ? 'image-failed' : 'dispatch-failed',
        );
        return;
      }
    }
  });

  const validRefs = (
    uploaded: ReadonlyMap<string, unknown> | undefined,
    attachments: SharedComposerDraft['attachments'],
  ): boolean =>
    attachments.every(attachment =>
      attachment.uri === undefined
        ? uploaded?.has(attachment.id) === true
        : isAbsolute(attachment.uri) && !attachment.uri.includes('\0'),
    );

  const preflightRewindImages = Effect.fnUntraced(function* (
    ref: SessionKey,
    attachments: SharedComposerDraft['attachments'],
  ) {
    const countRejected = imageCountRejection(attachments.length);
    if (countRejected !== undefined) return yield* countRejected;
    const uploaded = images.get(sessionKey(ref))?.stored;
    const unavailable = new ImageAttachmentRejected({ message: 'A draft image could not be recovered' });
    const measured = yield* Effect.forEach(
      attachments,
      Effect.fnUntraced(function* (attachment) {
        const { uri, id, mimeType, name } = attachment;
        if (!isAllowedImageMimeType(mimeType)) return yield* unavailable;
        if (uri === undefined) {
          const stored = uploaded?.get(id);
          if (stored === undefined) return yield* unavailable;
          return stored.attachment;
        }
        if (!isAbsolute(uri) || uri.includes('\0')) return yield* unavailable;
        const info = yield* fs.stat(uri).pipe(Effect.mapError(() => unavailable));
        if (info.type !== 'File') return yield* unavailable;
        const byteLength = Number(info.size);
        const sizeRejected = imageSizeRejection(name, byteLength);
        if (sizeRejected !== undefined) return yield* sizeRejected;
        yield* fs.access(uri, { readable: true }).pipe(Effect.mapError(() => unavailable));
        return { byteLength, mimeType, name };
      }),
    );
    const rejected = imageAttachmentsRejection(measured);
    if (rejected !== undefined) return yield* rejected;
  });

  const initializeDraft = (
    ref: SessionKey,
    text: string,
    attachments: SharedComposerDraft['attachments'],
    inlines: readonly InlineImage[],
  ) => {
    if (
      !inlines.every(image => uploadImage(ref, image)) ||
      !validRefs(images.get(sessionKey(ref))?.stored, attachments)
    ) {
      return undefined;
    }
    return modifyHarnessSnapshot(harness.registry, ref.launchTarget, current => {
      if (!Object.hasOwn(current.sessions, ref.sessionId)) return [undefined, current];
      const next = setSessionDraft(current, ref.sessionId, { attachments, text });
      return [next.drafts?.[ref.sessionId]?.version, next];
    });
  };

  const run = (command: ComposerCommand, reply: CommandReply, hooks: TurnHooks): Effect.Effect<unknown, unknown> => {
    const { input } = command;
    const { launchTarget, sessionId } = input;
    switch (command.op) {
      case 'uploadImage':
        return Effect.sync(() => {
          reply(uploadImage(input, command.input.image) ? 'ok' : 'image-failed');
        });
      case 'getImage':
        return Effect.sync(() => {
          const image = images.get(sessionKey(input))?.stored.get(command.input.id)?.wire;
          if (image === undefined) reply('refused');
          else reply('ok', { image });
        });
      case 'cancel':
        return Effect.gen(function* () {
          stopWaitingToDispatch(input);
          restoreQueue(input);
          const cancelled = yield* harness.cancel(input);
          const child = committedHarnessSnapshot(harness.registry, launchTarget).subagents[sessionId];
          reply(!cancelled && child?.kind === 'native' ? 'refused' : 'ok', { cancelled });
        });
      case 'editQueued':
        return Effect.sync(() => {
          stopWaitingToDispatch(input);
          restoreQueue(input);
          reply('ok');
        });
      case 'queue':
        return Effect.gen(function* () {
          const parent = yield* Effect.option(Effect.currentSpan);
          const uploaded = attachmentData(input);
          const outcome = modifyHarnessSnapshot(harness.registry, launchTarget, current => {
            const draft = current.drafts?.[sessionId];
            if (
              draft?.version !== command.input.version ||
              sessionTurnAction(current, sessionId, {
                hasContent: draft.text.trim() !== '' || draft.attachments.length > 0,
                steeringSupported: current.agentCapabilities.steeringSupported,
              })._tag !== 'Steer'
            ) {
              return ['refused', current] as const;
            }
            const joined: Pick<SharedComposerDraft, 'attachments' | 'text'> =
              draft.queued === undefined ? draft : mergeDrafts(draft.queued, draft);
            const bytes = joined.attachments.reduce<number>(
              (total, image) => total + (uploaded.get(image.id)?.byteLength ?? 0),
              0,
            );
            if (
              !validRefs(uploaded, joined.attachments) ||
              joined.attachments.length > IMAGE_ATTACH_MAX_COUNT ||
              bytes > IMAGE_ATTACH_MAX_BYTES_TOTAL
            ) {
              return ['refused', current] as const;
            }
            return [
              draft.queued === undefined ? 'start' : 'merged',
              setSessionDraft(current, sessionId, {
                attachments: [],
                editFloor: draft.version + 1,
                error: undefined,
                queued: { attachments: joined.attachments, text: joined.text, version: draft.version },
                text: '',
              }),
            ] as const;
          });
          reply(outcome === 'refused' ? 'refused' : 'ok');
          if (outcome === 'start') {
            const key = sessionKey(input);
            const token = Deferred.makeUnsafe<undefined>();
            dispatchers.set(key, token);
            const dispatch = dispatchQueued(command.commandId, input, hooks, token);
            fork(
              (Option.isSome(parent) ? dispatch.pipe(Effect.withParentSpan(parent.value)) : dispatch).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    if (dispatchers.get(key) === token) dispatchers.delete(key);
                  }),
                ),
              ),
            );
          }
        });
      case 'rewind':
        return Effect.gen(function* () {
          const snapshot = committedHarnessSnapshot(harness.registry, launchTarget);
          const session = snapshot.sessions[sessionId];
          const cursor =
            session === undefined ? undefined : rewindCursorForItem(session.transcript, command.input.itemId);
          // A Steer may still restore its consumed draft even after its turn ends.
          if (
            cursor === undefined ||
            (command.input.cursorId !== undefined && command.input.cursorId !== cursor.cursorId) ||
            (images.get(sessionKey(input))?.pinned.size ?? 0) > 0
          ) {
            reply('refused');
            return;
          }
          const owner = crypto.randomUUID();
          const refusal = modifyHarnessSnapshot(harness.registry, launchTarget, current =>
            beginRewind(current, sessionId, owner),
          );
          if (refusal !== undefined) {
            reply('refused');
            return;
          }
          const attachments: SharedComposerDraft['attachments'][number][] = [];
          const { pinned } = imageCache(input);
          yield* Effect.gen(function* () {
            // Reusing one image and uploading the next can sweep the cache before ACP even sees the request.
            pinned.add(attachments);
            for (const image of cursor.item.images ?? []) {
              const { uri } = image;
              if (uri !== undefined && (uri.startsWith('file:') || isAbsolute(uri))) {
                const path = uri.startsWith('file:')
                  ? Option.getOrUndefined(Option.liftThrowable(fileURLToPath)(uri))
                  : uri;
                if (path === undefined) {
                  reply('image-failed');
                  return;
                }
                attachments.push({
                  id: crypto.randomUUID(),
                  mimeType: image.mimeType,
                  name: image.name ?? 'Image',
                  uri: path,
                });
              } else {
                const preview = image.previewDataUrl ?? (uri?.startsWith('data:') === true ? uri : undefined);
                const existing = [...attachmentData(input).values()].find(data => data.previewDataUrl === preview);
                if (existing !== undefined) {
                  const { id, mimeType, name } = existing;
                  attachments.push({ id, mimeType, name });
                } else {
                  const data = preview === undefined ? undefined : parseDataUrlBase64(preview);
                  const id = crypto.randomUUID();
                  const name = image.name ?? 'Image';
                  if (data === undefined || !uploadImage(input, { ...data, id, name })) {
                    reply('image-failed');
                    return;
                  }
                  attachments.push({ id, mimeType: data.mimeType, name });
                }
              }
            }
            const previous = committedHarnessSnapshot(harness.registry, launchTarget).drafts?.[sessionId];
            const recalled = { attachments, text: recallUserMessageText(cursor.item) };
            const draft =
              previous === undefined
                ? recalled
                : mergeDrafts(
                    previous.queued === undefined ? previous : mergeDrafts(previous.queued, previous),
                    recalled,
                  );
            const validation = yield* Effect.result(preflightRewindImages(input, draft.attachments));
            const canDispatch = () => {
              const latest = committedHarnessSnapshot(harness.registry, launchTarget);
              const transcript = latest.sessions[sessionId]?.transcript;
              const confirmed =
                transcript === undefined ? undefined : rewindCursorForItem(transcript, command.input.itemId);
              return (
                holdsRewind(latest, sessionId, owner) &&
                confirmed?.item === cursor.item &&
                confirmed.cursorId === cursor.cursorId &&
                latest.drafts?.[sessionId] === previous
              );
            };
            if (validation._tag === 'Failure') {
              reply('image-failed');
              return;
            }
            if (
              !canDispatch() ||
              !(yield* harness.rewind({ launchTarget, sessionId, cursorId: cursor.cursorId, owner, canDispatch }))
            ) {
              reply('refused');
              return;
            }
            const restored = modifyHarnessSnapshot(harness.registry, launchTarget, current => {
              if (!holdsRewind(current, sessionId, owner)) return [false, current];
              // Queue Edit and Cancel can restore the queue while ACP runs. The validated merge already includes it.
              return [
                true,
                setSessionDraft(current, sessionId, {
                  ...draft,
                  editFloor: (current.drafts?.[sessionId]?.version ?? 0) + 1,
                  error: undefined,
                  queued: undefined,
                }),
              ];
            });
            reply(restored ? 'ok' : 'refused');
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                pinned.delete(attachments);
                modifyHarnessSnapshot(harness.registry, launchTarget, current => [
                  undefined,
                  endRewind(current, sessionId, owner),
                ]);
              }),
            ),
          );
        });
      case 'steer':
        return Effect.gen(function* () {
          const draft = committedHarnessSnapshot(harness.registry, launchTarget).drafts?.[sessionId];
          if (draft?.version !== command.input.version) {
            reply('refused');
            return;
          }
          const key = sessionKey(input);
          let consumed: SessionImages | undefined;
          let accepted = false;
          yield* harness
            .steerDraft(
              {
                launchTarget,
                sessionId,
                text: draft.text,
                canBegin: () => hooks.canDispatch(input),
                onAccepted: Effect.sync(() => {
                  accepted = true;
                  hooks.accept(input);
                  reply('ok');
                }),
                beforeSteer: Effect.suspend(() => {
                  const applied = modifyHarnessSnapshot(harness.registry, launchTarget, current => {
                    const action = sessionTurnAction(current, sessionId, {
                      hasContent: draft.text.trim() !== '' || draft.attachments.length > 0,
                      steeringSupported: current.agentCapabilities.steeringSupported,
                    });
                    if (action._tag !== 'Steer' || current.drafts?.[sessionId] !== draft) {
                      return [false, current];
                    }
                    return [
                      true,
                      setSessionDraft(current, sessionId, {
                        attachments: [],
                        editFloor: draft.version + 1,
                        error: undefined,
                        text: '',
                      }),
                    ];
                  });
                  if (!applied) return Effect.fail(new SharedDraftUnavailable({ alreadyAccepted: false }));
                  // ACP can reject after the draft is consumed. Keep its bytes until any restoration is committed.
                  consumed = imageCache(input);
                  consumed.pinned.add(draft.attachments);
                  return Effect.void;
                }),
              },
              draft.attachments,
              attachmentData(input),
            )
            .pipe(
              Effect.match({
                onFailure: error => {
                  if (
                    consumed !== undefined &&
                    images.get(key) === consumed &&
                    !(error instanceof SteerFallbackTurnFailed)
                  ) {
                    modifyHarnessSnapshot(harness.registry, launchTarget, current => {
                      const latest = current.drafts?.[sessionId];
                      // Release drops the live Session, while Delete also removes the draft.
                      if (latest === undefined) return [undefined, current];
                      return [
                        undefined,
                        setSessionDraft(current, sessionId, {
                          ...mergeDrafts(draft, latest),
                          editFloor: latest.version + 1,
                        }),
                      ];
                    });
                  }
                  if (!accepted) reply(error instanceof ImageAttachmentRejected ? 'image-failed' : 'refused');
                },
                onSuccess: () => {
                  if (!accepted) reply('ok');
                },
              }),
              Effect.ensuring(
                Effect.sync(() => {
                  consumed?.pinned.delete(draft.attachments);
                }),
              ),
            );
        });
      case 'replaceDraft':
        return Effect.sync(() => {
          const attachments = command.input.attachments ?? [];
          const refsValid = validRefs(images.get(sessionKey(input))?.stored, attachments);
          const version = modifyHarnessSnapshot(harness.registry, launchTarget, current => {
            const draft = current.drafts?.[sessionId];
            if (
              !refsValid ||
              (attachments.length > IMAGE_ATTACH_MAX_COUNT &&
                (draft === undefined ||
                  attachments.length >= draft.attachments.length ||
                  new Set(attachments.map(image => image.id)).size !== attachments.length ||
                  attachments.some(
                    image =>
                      !draft.attachments.some(
                        existing =>
                          existing.id === image.id &&
                          existing.uri === image.uri &&
                          existing.mimeType === image.mimeType &&
                          existing.name === image.name,
                      ),
                  ))) ||
              !Object.hasOwn(current.sessions, sessionId) ||
              current.sessions[sessionId].pendingClientRequest === 'rewind' ||
              command.input.version < (draft?.editFloor ?? 0) ||
              command.input.version > (draft?.version ?? 0) ||
              (command.input.requireExactVersion === true && command.input.version !== (draft?.version ?? 0))
            ) {
              return [undefined, current];
            }
            const next = setSessionDraft(current, sessionId, {
              attachments,
              error: undefined,
              text: command.input.text,
            });
            return [next.drafts?.[sessionId]?.version, next];
          });
          if (version === undefined) reply('refused');
          else reply('ok', { draftVersion: version });
        });
      case 'send':
        return Effect.suspend(() => {
          const draft = committedHarnessSnapshot(harness.registry, launchTarget).drafts?.[sessionId];
          if (hasAcceptedSend(draft, command.input.version, command.commandId)) {
            return Effect.sync(() => {
              reply('already-accepted');
            });
          }
          if (draft?.version !== command.input.version) {
            return Effect.sync(() => {
              reply('refused');
            });
          }
          let accepted = false;
          return harness
            .sendDraft(
              {
                acceptance: { commandId: command.commandId, draftVersion: command.input.version },
                canBegin: () => hooks.canDispatch(input),
                launchTarget,
                onAccepted: Effect.sync(() => {
                  accepted = true;
                  hooks.accept(input);
                  reply('accepted');
                }),
                sessionId,
                text: draft?.text ?? '',
              },
              draft?.attachments ?? [],
              attachmentData(input),
            )
            .pipe(
              Effect.catch(error =>
                Effect.sync(() => {
                  if (accepted) return;
                  if (error instanceof SharedDraftUnavailable) {
                    reply(error.alreadyAccepted ? 'already-accepted' : 'refused');
                  } else if (error instanceof ImageAttachmentRejected) {
                    reply('image-failed');
                  } else {
                    reply(error instanceof ComposerActionUnavailable ? 'refused' : 'failed');
                  }
                }),
              ),
            );
        });
    }
  };

  return { deleteImages, initializeDraft, pruneImages, restoreQueue, run };
};
