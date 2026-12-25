import {
  composerImageAttachmentFromPath,
  ImageAttachmentRejected,
} from '@lib/orchestration/harness/composerImageAttachment';
import type { ComposerImageAttachment } from '@lib/orchestration/harness/composerImageAttachment';
import { parseDataUrlBase64 } from '@lib/orchestration/harness/imageDataUrl';
import { sessionKey } from '@lib/orchestration/protocol';
import type { InlineImage, SessionCommand, SessionKey } from '@lib/orchestration/protocol';
import { Clock, Deferred, Effect, Schema, Semaphore, Stream } from 'effect';
import { Path } from 'effect/Path';
import { Atom, AtomRegistry } from 'effect/reactivity';

import { promptSent } from '../analytics/catalog.ts';
import { captureEvent } from '../analytics/trackEvent.ts';
import { hubControlAtom, hubFeedsAtom, sessionFeed } from '../host/hubControl.ts';
import type { HubControl } from '../host/hubControl.ts';

type Registry = AtomRegistry.AtomRegistry;
type Attachment = NonNullable<Extract<SessionCommand, { op: 'replaceDraft' }>['input']['attachments']>[number];

export type SharedDraftContent = { readonly draft: string; readonly attachments: readonly ComposerImageAttachment[] };

export type DraftRevision = { readonly instance: symbol; readonly version: number };

export type DraftRecovery = {
  readonly content: SharedDraftContent;
  readonly version: number;
  readonly instance: symbol | undefined;
  readonly reason?: 'send-refused';
};

type DraftEdit = {
  readonly instance: symbol | undefined;
  readonly content: SharedDraftContent;
  readonly done: Deferred.Deferred<number | undefined>;
  committedVersion?: number;
};

export const pendingDraftEditAtom = Atom.family((_key: string) =>
  Atom.make<DraftEdit | undefined>(undefined).pipe(Atom.keepAlive),
);

export const draftPreviewsAtom = Atom.family((_key: string) =>
  Atom.make<ReadonlyMap<string, ComposerImageAttachment>>(new Map()).pipe(Atom.keepAlive),
);

const draftLockAtom = Atom.family((_key: string) => Atom.make(() => Semaphore.makeUnsafe(1)).pipe(Atom.keepAlive));
const uploadedAtom = Atom.family((_key: string) =>
  Atom.make(() => new Map<string, { readonly instance: symbol; readonly uploadedAt: number }>()).pipe(Atom.keepAlive),
);

export const toAttachmentReference = Effect.fnUntraced(function* ({
  id,
  mimeType,
  name,
  uri,
}: ComposerImageAttachment) {
  if (uri === undefined) return { id, mimeType, name } satisfies Attachment;
  const path = yield* Path;
  if (path.isAbsolute(uri)) return { id, mimeType, name, uri } satisfies Attachment;
  const url = yield* Schema.decodeUnknownEffect(Schema.URLFromString)(uri).pipe(
    Effect.mapError(() => new ImageAttachmentRejected({ message: 'Invalid attachment file URL.' })),
  );
  const file = yield* path
    .fromFileUrl(url)
    .pipe(Effect.mapError(() => new ImageAttachmentRejected({ message: 'Invalid attachment file URL.' })));
  return { id, mimeType, name, uri: file } satisfies Attachment;
});

export const toInlineImage = (image: ComposerImageAttachment): InlineImage | undefined => {
  if (image.uri !== undefined) return undefined;
  const parsed = parseDataUrlBase64(image.previewDataUrl);
  return parsed === undefined
    ? undefined
    : {
        data: parsed.data,
        id: image.id,
        mimeType: image.mimeType,
        name: image.name,
      };
};

export const attachmentPreview = (
  images: ReadonlyMap<string, ComposerImageAttachment>,
  attachment: Attachment,
): ComposerImageAttachment => images.get(attachment.id) ?? { ...attachment, previewDataUrl: '', byteLength: 0 };

const upload = Effect.fnUntraced(function* (
  registry: Registry,
  hub: HubControl,
  ref: SessionKey,
  content: SharedDraftContent,
) {
  const key = sessionKey(ref);
  const images = registry.get(uploadedAtom(key));
  const draft = sessionFeed(registry.get(hubFeedsAtom), ref)?.state?.draft;
  const retained = new Set(
    [...(draft?.attachments ?? []), ...(draft?.queued?.attachments ?? [])].map(image => image.id),
  );
  const now = yield* Clock.currentTimeMillis;
  const missing = content.attachments.filter(image => {
    const uploaded = images.get(image.id);
    return (
      image.uri === undefined &&
      !retained.has(image.id) &&
      (uploaded?.instance !== hub.instance || now - uploaded.uploadedAt >= 55_000)
    );
  });
  for (const image of missing) {
    const inline = toInlineImage(image);
    if (inline === undefined) return false;
    const result = yield* hub.command({ op: 'uploadImage', input: { ...ref, image: inline } });
    if (result?.status !== 'ok') return false;
    images.set(image.id, { instance: hub.instance, uploadedAt: yield* Clock.currentTimeMillis });
  }
  return true;
});

export const readSharedDraft = (registry: Registry, ref: SessionKey): SharedDraftContent => {
  const key = sessionKey(ref);
  const pending = registry.get(pendingDraftEditAtom(key));
  if (pending !== undefined) return pending.content;
  const draft = sessionFeed(registry.get(hubFeedsAtom), ref)?.state?.draft;
  return {
    draft: draft?.text ?? '',
    attachments: (draft?.attachments ?? []).map(image =>
      attachmentPreview(registry.get(draftPreviewsAtom(key)), image),
    ),
  };
};

export const failedDraftEditAtom = Atom.family((_key: string) =>
  Atom.make<DraftRecovery | undefined>(undefined).pipe(Atom.keepAlive),
);

export const replaceSharedDraft = Effect.fnUntraced(function* (
  registry: Registry,
  ref: SessionKey,
  content: SharedDraftContent,
  exact?: DraftRevision,
) {
  const hub = registry.get(hubControlAtom);
  const feed = sessionFeed(registry.get(hubFeedsAtom), ref);
  const currentVersion = feed?.state?.draft?.version ?? 0;
  if (exact !== undefined && (hub?.instance !== exact.instance || currentVersion !== exact.version)) {
    return undefined;
  }
  const version = exact?.version ?? currentVersion;
  const key = sessionKey(ref);
  const atom = pendingDraftEditAtom(key);
  const edit: DraftEdit = { content, instance: hub?.instance, done: Deferred.makeUnsafe<number | undefined>() };
  registry.set(atom, edit);
  registry.update(
    draftPreviewsAtom(key),
    previous => new Map([...previous, ...content.attachments.map(image => [image.id, image] as const)]),
  );
  return yield* registry
    .get(draftLockAtom(key))
    .withPermit(
      Effect.gen(function* () {
        if (hub === undefined || feed?.recovering !== false || registry.get(hubControlAtom) !== hub) return undefined;
        if (!(yield* upload(registry, hub, ref, content))) return undefined;
        const result = yield* hub.command({
          op: 'replaceDraft',
          input: {
            ...ref,
            version,
            attachments: yield* Effect.forEach(content.attachments, toAttachmentReference),
            text: content.draft,
            ...(exact === undefined ? {} : { requireExactVersion: true }),
          },
        });
        edit.committedVersion = result?.status === 'ok' ? result.draftVersion : undefined;
        return edit.committedVersion;
      }).pipe(
        Effect.orElseSucceed(() => undefined),
        Effect.tap(committed => Deferred.succeed(edit.done, committed)),
      ),
    )
    .pipe(
      Effect.ensuring(
        Effect.sync(() => {
          Deferred.doneUnsafe(edit.done, Effect.succeed(undefined));
          const latestVersion = sessionFeed(registry.get(hubFeedsAtom), ref)?.state?.draft?.version ?? 0;
          if (
            registry.get(atom) === edit &&
            (edit.committedVersion === undefined || latestVersion >= edit.committedVersion)
          ) {
            if (edit.committedVersion === undefined && exact === undefined) {
              registry.set(failedDraftEditAtom(key), { content, instance: hub?.instance, version });
            }
            registry.set(atom, undefined);
          }
        }),
      ),
      Effect.uninterruptible,
    );
});

export const reconcileDraftEdit = (registry: Registry, ref: SessionKey, version: number) => {
  const atom = pendingDraftEditAtom(sessionKey(ref));
  const pending = registry.get(atom);
  if (pending?.committedVersion !== undefined && version >= pending.committedVersion) registry.set(atom, undefined);
};

// Keep image replies below the connection's control outbox limit.
const inlinePreviewLock = Semaphore.makeUnsafe(1);

export const loadSharedPreview = Effect.fnUntraced(function* (hub: HubControl, ref: SessionKey, image: Attachment) {
  if (image.uri !== undefined) {
    const path = yield* Path;
    if (!path.isAbsolute(image.uri)) {
      return yield* new ImageAttachmentRejected({ message: 'Expected an absolute image path.' });
    }
    const preview = yield* composerImageAttachmentFromPath(image.uri, image.mimeType);
    return { ...preview, id: image.id, name: image.name };
  }
  const result = yield* inlinePreviewLock.withPermit(
    // Once on the wire, wait for the reply even if a feed change interrupts the preview reader.
    hub.command({ op: 'getImage', input: { ...ref, id: image.id } }).pipe(Effect.uninterruptible),
  );
  if (result?.image === undefined) return undefined;
  const { data } = result.image;
  return { ...image, byteLength: atob(data).length, previewDataUrl: `data:${image.mimeType};base64,${data}` };
});

export type SendAttempt = DraftRecovery &
  DraftRevision & {
    readonly commandId: string;
    readonly unknown: boolean;
  };

export const sendAttemptAtom = Atom.family((_key: string) =>
  Atom.make<SendAttempt | undefined>(undefined).pipe(Atom.keepAlive),
);

const sendReceipt = (feed: ReturnType<typeof sessionFeed>, attempt: SendAttempt) =>
  feed?.state?.acceptedSends?.find(
    entry => entry.commandId === attempt.commandId || entry.draftVersion === attempt.version,
  );

export const canDiscardUnknownSend = (
  attempt: SendAttempt,
  instance: symbol | undefined,
  feed: ReturnType<typeof sessionFeed>,
): boolean => {
  if (!attempt.unknown || instance === undefined) return false;
  if (instance !== attempt.instance) return true;
  const version = feed?.state?.draft?.version;
  // The Hub checks the submitted version again when it begins the turn. An older version
  // missing from this snapshot's receipts can no longer be accepted.
  return (
    feed?.recovering === false && version !== undefined && version > attempt.version && !sendReceipt(feed, attempt)
  );
};

export const submitSharedDraft = Effect.fnUntraced(function* (
  registry: Registry,
  ref: SessionKey,
  op: 'send' | 'steer' | 'queue',
) {
  const hub = registry.get(hubControlAtom);
  const feed = sessionFeed(registry.get(hubFeedsAtom), ref);
  if (hub === undefined || feed?.recovering !== false) return;
  const key = sessionKey(ref);
  const pending = registry.get(pendingDraftEditAtom(key));
  const content = readSharedDraft(registry, ref);
  const version = pending === undefined ? feed.state?.draft?.version : yield* Deferred.await(pending.done);
  if (
    version === undefined ||
    (pending !== undefined && pending.instance !== hub.instance) ||
    registry.get(hubControlAtom) !== hub
  ) {
    if (pending !== undefined) {
      registry.set(failedDraftEditAtom(key), {
        content,
        instance: pending.instance,
        version: version ?? feed.state?.draft?.version ?? 0,
      });
    }
    return;
  }
  const recordSent = (attachmentCount: number) =>
    captureEvent(promptSent({ launchTarget: ref.launchTarget, attachmentCount }));
  if (op === 'steer') {
    const result = yield* hub.command({ op, input: { ...ref, version } });
    if (result?.status === 'image-failed') {
      return yield* new ImageAttachmentRejected({ message: 'The Hub could not prepare an attached image.' });
    }
    if (result?.status === 'ok') yield* recordSent(content.attachments.length);
    return;
  }

  if (op === 'queue') {
    const commandId = crypto.randomUUID();
    const result = yield* hub.command({ op, input: { ...ref, version } }, commandId);
    if (result !== undefined && result.status !== 'ok') return;
    // The first enqueue owns the combined prompt. Its eventual receipt carries the final attachment count.
    const resolution = Atom.make(get => {
      const current = get(hubControlAtom);
      if (current === undefined) return undefined;
      if (current.instance !== hub.instance) return 'ended' as const;
      const latest = sessionFeed(get(hubFeedsAtom), ref);
      if (latest === undefined) return 'ended' as const;
      if (latest.recovering) return undefined;
      const receipt = latest.state?.acceptedSends?.find(entry => entry.commandId === commandId);
      if (receipt !== undefined) return receipt.attachmentCount ?? content.attachments.length;
      const draft = latest.state?.draft;
      if (draft === null || (draft !== undefined && draft.version > version && draft.queued === undefined)) {
        return 'ended' as const;
      }
    });
    const decision = yield* AtomRegistry.toStream(registry, resolution).pipe(
      Stream.filter(value => value !== undefined),
      Stream.runHead,
    );
    if (decision._tag === 'Some' && typeof decision.value === 'number') yield* recordSent(decision.value);
    return;
  }

  const attemptAtom = sendAttemptAtom(key);
  if (registry.get(attemptAtom) !== undefined) return;
  const commandId = crypto.randomUUID();
  const hydrated = yield* Effect.forEach(content.attachments, image =>
    image.uri !== undefined || image.previewDataUrl !== ''
      ? Effect.succeed(image)
      : loadSharedPreview(hub, ref, image).pipe(Effect.orElseSucceed(() => undefined)),
  );
  if (registry.get(attemptAtom) !== undefined) return;
  if (hydrated.some(image => image === undefined) || registry.get(hubControlAtom) !== hub) {
    registry.set(failedDraftEditAtom(key), {
      content: { ...content, attachments: content.attachments.map((image, index) => hydrated[index] ?? image) },
      instance: hub.instance,
      version,
    });
    return;
  }
  const attempt = {
    commandId,
    instance: hub.instance,
    content: { ...content, attachments: hydrated.filter(image => image !== undefined) },
    unknown: false,
    version,
  };
  registry.set(attemptAtom, attempt);
  const result = yield* hub.command({ op, input: { ...ref, version } }, commandId);
  if (result !== undefined) {
    registry.set(attemptAtom, undefined);
    if (result.status === 'accepted') yield* recordSent(content.attachments.length);
    if (result.status === 'refused') {
      registry.set(failedDraftEditAtom(key), {
        content: attempt.content,
        instance: attempt.instance,
        version,
        reason: 'send-refused',
      });
    }
    if (result.status === 'image-failed') {
      return yield* new ImageAttachmentRejected({ message: 'The Hub could not prepare an attached image.' });
    }
    return;
  }

  registry.set(attemptAtom, { ...attempt, unknown: true });
  const resolution = Atom.make(get => {
    if (get(attemptAtom)?.commandId !== commandId) return 'dismissed' as const;
    const current = get(hubControlAtom);
    if (current?.instance !== hub.instance) return undefined;
    const latestFeed = sessionFeed(get(hubFeedsAtom), ref);
    if (latestFeed?.recovering !== false) return undefined;
    const receipt = sendReceipt(latestFeed, attempt);
    return receipt === undefined
      ? undefined
      : receipt.commandId === commandId
        ? ('accepted' as const)
        : ('duplicate' as const);
  });
  const decision = yield* AtomRegistry.toStream(registry, resolution).pipe(
    Stream.filter(outcome => outcome !== undefined),
    Stream.runHead,
  );
  if (decision._tag === 'None' || decision.value === 'dismissed') return;
  if (registry.get(attemptAtom)?.commandId === commandId) registry.set(attemptAtom, undefined);
  if (decision.value === 'accepted') yield* recordSent(content.attachments.length);
});

export const discardUnknownSend = (registry: Registry, ref: SessionKey, expected: SendAttempt) =>
  Effect.sync(() => {
    const atom = sendAttemptAtom(sessionKey(ref));
    const instance = registry.get(hubControlAtom)?.instance;
    const feed = sessionFeed(registry.get(hubFeedsAtom), ref);
    if (registry.get(atom) !== expected || !canDiscardUnknownSend(expected, instance, feed)) {
      return false;
    }
    registry.set(atom, undefined);
    return true;
  });

export const restoreUnknownSend = Effect.fnUntraced(function* (
  registry: Registry,
  ref: SessionKey,
  displayed: DraftRevision,
  expected: DraftRecovery,
) {
  const atom = sendAttemptAtom(sessionKey(ref));
  const attempt = registry.get(atom);
  const failed = failedDraftEditAtom(sessionKey(ref));
  const recovery = attempt?.unknown === true ? attempt : registry.get(failed);
  if (recovery !== expected) return false;
  const restored = yield* replaceSharedDraft(registry, ref, recovery.content, displayed);
  if (restored === undefined) return false;
  if (registry.get(atom) === recovery) registry.set(atom, undefined);
  if (registry.get(failed) === recovery) registry.set(failed, undefined);
  return true;
});
