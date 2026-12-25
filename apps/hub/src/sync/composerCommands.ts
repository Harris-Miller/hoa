/** Shared Composer commands. Runs transitions through the Harness writer and image/ACP work in Hub scope. */
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SharedComposerDraft } from '@lib/orchestration/harness/acpSessionBootstrap';
import {
  IMAGE_ATTACH_MAX_BYTES_PER,
  IMAGE_ATTACH_MAX_BYTES_TOTAL,
  IMAGE_ATTACH_MAX_COUNT,
  ImageAttachmentRejected,
  isAllowedImageMimeType,
} from '@lib/orchestration/harness/composerImageAttachment';
import type { ComposerImageAttachment } from '@lib/orchestration/harness/composerImageAttachment';
import { committedHarnessSnapshot, modifyHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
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
  isAttentionStopReason,
  SharedDraftUnavailable,
  SteerFallbackTurnFailed,
} from '@lib/orchestration/harness/promptTurn';
import type { PromptTurnResult } from '@lib/orchestration/harness/promptTurn';
import { rewindCursorForItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import { rewindSession } from '@lib/orchestration/harness/sessionVerbs';
import { sessionKey } from '@lib/orchestration/protocol';
import type {
  AttentionFrame,
  CommandResult,
  InlineImage,
  SessionCommand,
  SessionKey,
} from '@lib/orchestration/protocol';
import { Effect, Schema } from 'effect';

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
  readonly notify: (event: AttentionFrame['event']) => void;
};

export const makeComposerCommands = (
  harness: HubHarness,
  fork: (effect: Effect.Effect<void>) => unknown,
  awaitQueuedWindow: (ref: SessionKey) => Effect.Effect<boolean>,
) => {
  const images = new Map<
    string,
    Map<string, { readonly wire: InlineImage; readonly attachment: ComposerImageAttachment }>
  >();
  let heldImageBytes = 0;
  const dispatchers = new Map<string, object>();
  const attachmentData = (ref: SessionKey): ReadonlyMap<string, ComposerImageAttachment> =>
    new Map([...(images.get(sessionKey(ref)) ?? [])].map(([id, image]) => [id, image.attachment]));
  const uploadImage = (ref: SessionKey, image: InlineImage): boolean => {
    const key = sessionKey(ref);
    const stored = images.get(key) ?? new Map<string, { wire: InlineImage; attachment: ComposerImageAttachment }>();
    const existing = stored.get(image.id)?.wire;
    if (existing !== undefined) {
      return existing.data === image.data && existing.mimeType === image.mimeType && existing.name === image.name;
    }
    const bytes = Schema.decodeUnknownOption(Schema.Uint8ArrayFromBase64)(image.data);
    if (
      bytes._tag === 'None' ||
      bytes.value.length === 0 ||
      bytes.value.length > IMAGE_ATTACH_MAX_BYTES_PER ||
      !isAllowedImageMimeType(image.mimeType) ||
      heldImageBytes + bytes.value.length > 128 * 1024 * 1024
    ) {
      return false;
    }
    const { id, mimeType, name, data } = image;
    stored.set(id, {
      attachment: {
        byteLength: bytes.value.length,
        id,
        mimeType,
        name,
        previewDataUrl: `data:${mimeType};base64,${data}`,
      },
      wire: image,
    });
    images.set(key, stored);
    heldImageBytes += bytes.value.length;
    return true;
  };
  const deleteImages = (ref: SessionKey) => {
    const key = sessionKey(ref);
    for (const { attachment } of images.get(key)?.values() ?? []) heldImageBytes -= attachment.byteLength;
    images.delete(key);
  };

  const mergeDrafts = (
    first: Pick<SharedComposerDraft, 'attachments' | 'text'>,
    next: Pick<SharedComposerDraft, 'attachments' | 'text'>,
  ) => ({
    attachments: [...new Map([...first.attachments, ...next.attachments].map(item => [item.id, item])).values()],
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

  const notifyEnded = (ref: SessionKey, hooks: TurnHooks, result: PromptTurnResult): void => {
    if (result._tag === 'Ended' && result.failure === undefined && isAttentionStopReason(result.stopReason)) {
      hooks.notify({
        launchTarget: ref.launchTarget,
        sessionId: ref.sessionId,
        kind: 'turn-ended',
        stopReason: result.stopReason,
      });
    }
  };

  const dispatchQueued = Effect.fnUntraced(function* (
    commandId: string,
    ref: SessionKey,
    hooks: TurnHooks,
    token: object,
  ) {
    const { launchTarget, sessionId } = ref;
    const key = sessionKey(ref);
    const currentQueue = () => committedHarnessSnapshot(harness.registry, launchTarget).drafts?.[sessionId]?.queued;
    yield* awaitTurnEnd(harness.registry, launchTarget, sessionId);
    while (dispatchers.get(key) === token && (yield* awaitQueuedWindow(ref))) {
      const queued = currentQueue();
      if (queued === undefined || dispatchers.get(key) !== token) return;
      let disconnectedAtAdmission = false;
      const exit = yield* harness
        .sendDraft(
          {
            ...ref,
            acceptance: { commandId, draftVersion: queued.version },
            canBegin: () => {
              disconnectedAtAdmission = !hooks.canDispatchQueued(ref);
              return dispatchers.get(key) === token && !disconnectedAtAdmission;
            },
            fromQueue: true,
            onDispatched: Effect.sync(() => {
              if (dispatchers.get(key) === token) dispatchers.delete(key);
              hooks.accept(ref);
            }),
            text: queued.text,
          },
          queued.attachments,
          attachmentData(ref),
        )
        .pipe(Effect.result);
      if (exit._tag === 'Success') {
        notifyEnded(ref, hooks, exit.success);
        return;
      }
      if (dispatchers.get(key) !== token) return;
      if (currentQueue() === queued && !disconnectedAtAdmission && hooks.canDispatchQueued(ref)) {
        restoreQueue(
          ref,
          queued.version,
          exit.failure instanceof ImageAttachmentRejected ? 'image-failed' : 'dispatch-failed',
        );
        return;
      }
    }
  });

  const validRefs = (ref: SessionKey, attachments: SharedComposerDraft['attachments']): boolean =>
    attachments.every(attachment =>
      attachment.uri === undefined
        ? images.get(sessionKey(ref))?.has(attachment.id) === true
        : isAbsolute(attachment.uri) && !attachment.uri.includes('\0'),
    );

  const initializeDraft = (
    ref: SessionKey,
    text: string,
    attachments: SharedComposerDraft['attachments'],
    inlines: readonly InlineImage[],
  ) => {
    if (!inlines.every(image => uploadImage(ref, image)) || !validRefs(ref, attachments)) return undefined;
    return modifyHarnessSnapshot(harness.registry, ref.launchTarget, current => {
      if (!Object.hasOwn(current.sessions, ref.sessionId)) return [undefined, current];
      const next = setSessionDraft(current, ref.sessionId, { attachments, text });
      return [next.drafts?.[ref.sessionId]?.version, next];
    });
  };

  const run = (
    command: ComposerCommand,
    reply: (status: CommandResult['status'], session?: SessionKey, image?: InlineImage) => void,
    hooks: TurnHooks,
  ): Effect.Effect<unknown, unknown> => {
    const { input } = command;
    const { launchTarget, sessionId } = input;
    switch (command.op) {
      case 'uploadImage':
        return Effect.sync(() => {
          reply(uploadImage(input, command.input.image) ? 'ok' : 'image-failed');
        });
      case 'getImage':
        return Effect.sync(() => {
          const image = images.get(sessionKey(input))?.get(command.input.id)?.wire;
          reply(image === undefined ? 'refused' : 'ok', undefined, image);
        });
      case 'cancel':
        return Effect.sync(() => {
          dispatchers.delete(sessionKey(input));
          restoreQueue(input);
        }).pipe(
          Effect.andThen(harness.cancel(input)),
          Effect.tap(() =>
            Effect.sync(() => {
              reply('ok');
            }),
          ),
        );
      case 'editQueued':
        return Effect.sync(() => {
          dispatchers.delete(sessionKey(input));
          restoreQueue(input);
          reply('ok');
        });
      case 'queue':
        return Effect.sync(() => {
          const uploaded = attachmentData(input);
          const outcome = modifyHarnessSnapshot(harness.registry, launchTarget, current => {
            const draft = current.drafts?.[sessionId];
            const session = current.sessions[sessionId];
            if (
              draft?.version !== command.input.version ||
              session?.pendingClientRequest !== 'prompt' ||
              session.promptCancelRequested === true ||
              (draft.text.trim() === '' && draft.attachments.length === 0)
            ) {
              return ['refused', current] as const;
            }
            const joined: Pick<SharedComposerDraft, 'attachments' | 'text'> =
              draft.queued === undefined ? draft : mergeDrafts(draft.queued, draft);
            const bytes = joined.attachments.reduce<number>(
              (total, image) => total + (uploaded.get(image.id)?.byteLength ?? 0),
              0,
            );
            if (joined.attachments.length > IMAGE_ATTACH_MAX_COUNT || bytes > IMAGE_ATTACH_MAX_BYTES_TOTAL) {
              return ['refused', current] as const;
            }
            return [
              draft.queued === undefined ? 'start' : 'merged',
              setSessionDraft(current, sessionId, {
                attachments: [],
                editFloor: draft.version + 1,
                queued: { attachments: joined.attachments, text: joined.text, version: draft.version },
                text: '',
              }),
            ] as const;
          });
          reply(outcome === 'refused' ? 'refused' : 'ok');
          if (outcome === 'start') {
            const key = sessionKey(input);
            const token = {};
            dispatchers.set(key, token);
            fork(
              dispatchQueued(command.commandId, input, hooks, token).pipe(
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
          const owner = crypto.randomUUID();
          const refusal = modifyHarnessSnapshot(harness.registry, launchTarget, current =>
            beginRewind(current, sessionId, owner),
          );
          if (refusal !== undefined) {
            reply('refused');
            return;
          }
          yield* Effect.gen(function* () {
            const snapshot = committedHarnessSnapshot(harness.registry, launchTarget);
            const session = snapshot.sessions[sessionId];
            const cursor =
              session === undefined ? undefined : rewindCursorForItem(session.transcript, command.input.itemId);
            if (cursor === undefined) {
              reply('refused');
              return;
            }
            const attachments: SharedComposerDraft['attachments'][number][] = [];
            for (const image of cursor.item.images ?? []) {
              const { uri } = image;
              if (uri !== undefined && (uri.startsWith('file:') || isAbsolute(uri))) {
                const path = uri.startsWith('file:') ? yield* Effect.try(() => fileURLToPath(uri)) : uri;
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
            if (!(yield* rewindSession(harness.registry, { ...input, cursorId: cursor.cursorId, owner }))) {
              reply('refused');
              return;
            }
            modifyHarnessSnapshot(harness.registry, launchTarget, current => {
              if (!holdsRewind(current, sessionId, owner)) return [undefined, current];
              const previous = current.drafts?.[sessionId];
              const recalled = { attachments, text: cursor.item.text };
              const draft =
                previous === undefined
                  ? recalled
                  : mergeDrafts(
                      previous.queued === undefined ? previous : mergeDrafts(previous.queued, previous),
                      recalled,
                    );
              return [
                undefined,
                setSessionDraft(current, sessionId, {
                  ...draft,
                  editFloor: (previous?.version ?? 0) + 1,
                  queued: undefined,
                }),
              ];
            });
            reply('ok');
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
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
          let consumed = false;
          yield* harness
            .steerDraft(
              {
                launchTarget,
                sessionId,
                text: draft.text,
                beforeSteer: Effect.suspend(() => {
                  consumed = modifyHarnessSnapshot(harness.registry, launchTarget, current => {
                    const action = sessionTurnAction(current, sessionId, {
                      hasContent: draft.text.trim() !== '' || draft.attachments.length > 0,
                      steeringSupported: current.agentCapabilities.steeringSupported,
                    });
                    if (action._tag !== 'Steer' || current.drafts?.[sessionId]?.version !== draft.version) {
                      return [false, current];
                    }
                    return [
                      true,
                      setSessionDraft(current, sessionId, {
                        attachments: [],
                        editFloor: draft.version + 1,
                        text: '',
                      }),
                    ];
                  });
                  return consumed ? Effect.void : Effect.fail(new SharedDraftUnavailable({ alreadyAccepted: false }));
                }),
              },
              draft.attachments,
              attachmentData(input),
            )
            .pipe(
              Effect.match({
                onFailure: error => {
                  if (consumed && !(error instanceof SteerFallbackTurnFailed)) {
                    modifyHarnessSnapshot(harness.registry, launchTarget, current => {
                      const latest = current.drafts?.[sessionId];
                      if (!Object.hasOwn(current.sessions, sessionId)) return [undefined, current];
                      return [
                        undefined,
                        setSessionDraft(current, sessionId, {
                          ...(latest === undefined ? draft : mergeDrafts(draft, latest)),
                          editFloor: (latest?.version ?? 0) + 1,
                        }),
                      ];
                    });
                  }
                  reply(error instanceof ImageAttachmentRejected ? 'image-failed' : 'refused');
                },
                onSuccess: () => {
                  reply('ok');
                },
              }),
            );
        });
      case 'replaceDraft':
        return Effect.sync(() => {
          const refsValid = validRefs(input, command.input.attachments ?? []);
          const applied = modifyHarnessSnapshot(harness.registry, launchTarget, current => {
            const draft = current.drafts?.[sessionId];
            if (
              !refsValid ||
              !Object.hasOwn(current.sessions, sessionId) ||
              current.sessions[sessionId].pendingClientRequest === 'rewind' ||
              command.input.version < (draft?.editFloor ?? 0) ||
              command.input.version > (draft?.version ?? 0)
            ) {
              return [false, current];
            }
            return [
              true,
              setSessionDraft(current, sessionId, {
                attachments: command.input.attachments ?? [],
                error: undefined,
                text: command.input.text,
              }),
            ];
          });
          reply(applied ? 'ok' : 'refused');
        });
      case 'send':
        return Effect.suspend(() => {
          const draft = committedHarnessSnapshot(harness.registry, launchTarget).drafts?.[sessionId];
          if (
            draft?.accepted?.has(command.input.version) === true ||
            [...(draft?.accepted?.values() ?? [])].includes(command.commandId)
          ) {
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
                onDispatched: Effect.sync(() => {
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
              Effect.tap(result =>
                Effect.sync(() => {
                  notifyEnded(input, hooks, result);
                }),
              ),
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

  return { deleteImages, initializeDraft, restoreQueue, run };
};
