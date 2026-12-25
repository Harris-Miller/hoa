import { ImageAttachmentRejected } from '@lib/orchestration/harness/composerImageAttachment';
import { directoryEditRefusalMessage } from '@lib/orchestration/harness/sessionDirectories';
import { unsupportedReopenMessage } from '@lib/orchestration/harness/sessionLifecycle';
import { sessionKey } from '@lib/orchestration/protocol';
import type {
  ClientMessage,
  CommandResult,
  FeedRef,
  PatchSettingsResult,
  SessionFeedState,
  SessionKey,
  SettingsPatch,
  SummaryFeedState,
} from '@lib/orchestration/protocol';
import { Effect, Schema } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

type Command = Extract<ClientMessage, { type: 'command' }>;
export type CommandInput<C extends Command = Command> = C extends Command ? Omit<C, 'commandId' | 'type'> : never;

export interface HubControl {
  readonly instance: symbol;
  readonly select: (selected: SessionKey | null) => Effect.Effect<void>;
  readonly subscribe: (feed: FeedRef) => Effect.Effect<void>;
  readonly unsubscribe: (feed: FeedRef) => Effect.Effect<void>;
  readonly command: (input: CommandInput, commandId?: string) => Effect.Effect<CommandResult | undefined>;
  readonly patchSettings: (patch: SettingsPatch | 'resetPreferences') => Effect.Effect<PatchSettingsResult | undefined>;
}

export const hubControlAtom = Atom.make<HubControl | undefined>(undefined).pipe(Atom.keepAlive);

export const hubSelectionAtom = Atom.make<SessionKey | null | undefined>(undefined).pipe(Atom.keepAlive);

type FeedEntry = {
  readonly ref: FeedRef;
  readonly state: SummaryFeedState | SessionFeedState | undefined;
  readonly recovering: boolean;
};

export const hubFeedsAtom = Atom.make<ReadonlyMap<string, FeedEntry>>(new Map()).pipe(Atom.keepAlive);

/** Set for this window across socket loss so actions never fall through to a local Harness. */
export const hubSessionModeAtom = Atom.make(false).pipe(Atom.keepAlive);

export const sessionFeed = (entries: ReadonlyMap<string, FeedEntry>, ref: SessionKey) => {
  const entry = entries.get(sessionKey(ref));
  if (entry?.ref.kind !== 'session') return undefined;
  const { state, recovering } = entry;
  return { recovering, state: state !== undefined && 'draft' in state ? state : undefined };
};

export class HubActionFailed extends Schema.TaggedError<HubActionFailed>()('HubActionFailed', {
  message: Schema.String,
}) {}

export const runHubAction = Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, input: CommandInput) {
  const hub = registry.get(hubControlAtom);
  if (hub === undefined) return yield* new HubActionFailed({ message: 'The HOA Hub is reconnecting.' });
  const result = yield* hub.command(input);
  if (input.op === 'rewind' && result?.status === 'image-failed') {
    return yield* new ImageAttachmentRejected({
      message: 'An image could not be recovered or the combined draft exceeds the attachment limits.',
    });
  }
  if (result?.status !== 'ok' && result?.status !== 'accepted') {
    return yield* new HubActionFailed({
      message:
        result?.reopenUnsupported === true
          ? unsupportedReopenMessage
          : result?.directoryRefusal === undefined
            ? 'The HOA Hub could not complete this action. Try again.'
            : directoryEditRefusalMessage[result.directoryRefusal],
    });
  }
  return result;
});
