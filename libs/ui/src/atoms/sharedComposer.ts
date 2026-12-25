import {
  composerImageAttachmentFromPath,
  ImageAttachmentRejected,
} from '@lib/orchestration/harness/composerImageAttachment';
import type { ComposerImageAttachment } from '@lib/orchestration/harness/composerImageAttachment';
import { parseDataUrlBase64 } from '@lib/orchestration/harness/imageDataUrl';
import { sessionKey } from '@lib/orchestration/protocol';
import type { InlineImage, SessionCommand, SessionKey } from '@lib/orchestration/protocol';
import { Deferred, Effect, Schema, Semaphore, Stream } from 'effect';
import { Path } from 'effect/Path';
import { Atom, AtomRegistry } from 'effect/reactivity';

import { promptSent } from '../analytics/catalog.ts';
import { captureEvent } from '../analytics/trackEvent.ts';
import { hubControlAtom, hubFeedsAtom, sessionFeed } from '../host/hubControl.ts';
import type { HubControl } from '../host/hubControl.ts';

type Registry = AtomRegistry.AtomRegistry;
type Attachment = NonNullable<Extract<SessionCommand, { op: 'replaceDraft' }>['input']['attachments']>[number];

export type SharedDraftContent = { readonly draft: string; readonly attachments: readonly ComposerImageAttachment[] };

type DraftEdit = {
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

export const toAttachmentReference = ({ id, mimeType, name, uri }: ComposerImageAttachment): Attachment =>
  uri === undefined ? { id, mimeType, name } : { id, mimeType, name, uri };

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
  const missing = content.attachments.filter(image => {
    const uploaded = images.get(image.id);
    return (
      image.uri === undefined &&
      !retained.has(image.id) &&
      (uploaded?.instance !== hub.instance || Date.now() - uploaded.uploadedAt >= 55_000)
    );
  });
  for (const image of missing) {
    const inline = toInlineImage(image);
    if (inline === undefined) return false;
    const result = yield* hub.command({ op: 'uploadImage', input: { ...ref, image: inline } });
    if (result?.status !== 'ok') return false;
    images.set(image.id, { instance: hub.instance, uploadedAt: Date.now() });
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

export const replaceSharedDraft = Effect.fnUntraced(function* (
  registry: Registry,
  ref: SessionKey,
  content: SharedDraftContent,
  exactVersion?: number,
) {
  const hub = registry.get(hubControlAtom);
  const feed = sessionFeed(registry.get(hubFeedsAtom), ref);
  if (hub === undefined || feed?.recovering !== false) return undefined;

  const version = exactVersion ?? feed.state?.draft?.version ?? 0;
  const key = sessionKey(ref);
  const atom = pendingDraftEditAtom(key);
  const edit: DraftEdit = { content, done: Deferred.makeUnsafe<number | undefined>() };
  registry.set(atom, edit);
  registry.update(
    draftPreviewsAtom(key),
    previous => new Map([...previous, ...content.attachments.map(image => [image.id, image] as const)]),
  );
  return yield* registry
    .get(draftLockAtom(key))
    .withPermit(
      Effect.gen(function* () {
        if (registry.get(hubControlAtom) !== hub) return undefined;
        if (!(yield* upload(registry, hub, ref, content))) return undefined;
        const result = yield* hub.command({
          op: 'replaceDraft',
          input: {
            ...ref,
            version,
            attachments: content.attachments.map(toAttachmentReference),
            text: content.draft,
            ...(exactVersion === undefined ? {} : { requireExactVersion: true }),
          },
        });
        edit.committedVersion = result?.draftVersion;
        return edit.committedVersion;
      }).pipe(Effect.tap(committed => Deferred.succeed(edit.done, committed))),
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

export const loadSharedPreview = Effect.fnUntraced(function* (hub: HubControl, ref: SessionKey, image: Attachment) {
  if (image.uri !== undefined) {
    const url = yield* Schema.decodeUnknownEffect(Schema.URLFromString)(image.uri);
    const path = yield* Path;
    const file = yield* path.fromFileUrl(url);
    const preview = yield* composerImageAttachmentFromPath(file, image.mimeType);
    return { ...preview, ...image };
  }
  const result = yield* hub.command({ op: 'getImage', input: { ...ref, id: image.id } });
  if (result?.image === undefined) return undefined;
  const { data } = result.image;
  return { ...image, byteLength: atob(data).length, previewDataUrl: `data:${image.mimeType};base64,${data}` };
});

type SendAttempt = {
  readonly commandId: string;
  readonly version: number;
  readonly content: SharedDraftContent;
  readonly unknown: boolean;
};

export const sendAttemptAtom = Atom.family((_key: string) =>
  Atom.make<SendAttempt | undefined>(undefined).pipe(Atom.keepAlive),
);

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
  if (version === undefined || registry.get(hubControlAtom) !== hub) return;
  if (op !== 'send') {
    const result = yield* hub.command({ op, input: { ...ref, version } });
    if (result?.status === 'image-failed') {
      return yield* new ImageAttachmentRejected({ message: 'The Hub could not prepare an attached image.' });
    }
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
  if (
    hydrated.some(image => image === undefined) ||
    registry.get(hubControlAtom) !== hub ||
    registry.get(attemptAtom) !== undefined
  ) {
    return;
  }
  const attempt = {
    commandId,
    content: { ...content, attachments: hydrated.filter(image => image !== undefined) },
    unknown: false,
    version,
  };
  registry.set(attemptAtom, attempt);
  const result = yield* hub.command({ op, input: { ...ref, version } }, commandId);
  const recordSent = captureEvent(
    promptSent({ launchTarget: ref.launchTarget, attachmentCount: content.attachments.length }),
  );
  if (result !== undefined) {
    registry.set(attemptAtom, undefined);
    if (result.status === 'accepted') yield* recordSent;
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
    const receipt = latestFeed.state?.acceptedSends?.find(
      entry => entry.commandId === commandId || entry.draftVersion === version,
    );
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
  registry.set(attemptAtom, undefined);
  if (decision.value === 'accepted') yield* recordSent;
});

export const restoreUnknownSend = Effect.fnUntraced(function* (
  registry: Registry,
  ref: SessionKey,
  displayedVersion: number,
) {
  const atom = sendAttemptAtom(sessionKey(ref));
  const attempt = registry.get(atom);
  if (attempt?.unknown !== true) return false;
  const restored = yield* replaceSharedDraft(registry, ref, attempt.content, displayedVersion);
  if (restored === undefined || registry.get(atom)?.commandId !== attempt.commandId) return false;
  registry.set(atom, undefined);
  return true;
});
