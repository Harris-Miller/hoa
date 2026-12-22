import { Predicate } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { applyLiveSessionUpdate } from '../host/harnessStateTransitions.ts';
import { setSubagentParent } from '../host/sessionRpc.ts';
import { modifyHarnessSnapshot, setPendingDrain } from './harnessSnapshot.ts';

/**
 * Streaming text coalescing at the Harness event boundary. Agent message and thought chunks are held for a short window
 * and published to the Backend harness snapshot as one chunk per run, so a stream costs a snapshot write, a transcript
 * copy and a render per window instead of per chunk (a Markdown reply re-renders its open block each time).
 *
 * The reducer stays authoritative: a flush applies one synthesized chunk per run through the unchanged
 * `applyLiveSessionUpdate`, and concatenating a run's text is exactly what applying its chunks one by one produces. Order
 * is preserved: a chunk only joins the run that arrived last, and every write to the launch target's snapshot (any
 * non-chunk update, Prompt turn end or cancel, permission or elicitation request, Steering, Connection lost, Session
 * teardown) drains the buffer first (`setPendingDrain`), so no write sees text older than its own update.
 */

/** The longest a buffered chunk waits before it is published, including when the Agent goes quiet. */
export const STREAM_FLUSH_WINDOW_MS = 50;

type ChunkKind = 'agent_message_chunk' | 'agent_thought_chunk';

type Run = {
  readonly kind: ChunkKind;
  readonly messageId: string | undefined;
  readonly pieces: string[];
  readonly sessionId: string;
};

type Buffer = { readonly runs: Run[]; readonly timer: ReturnType<typeof setTimeout> };

const buffers = new WeakMap<AtomRegistry.AtomRegistry, Map<AgentLaunchTarget, Buffer>>();

const bufferOf = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget): Buffer | undefined =>
  buffers.get(registry)?.get(launchTarget);

/** The run a plain text chunk belongs to, or `undefined` for anything the reducer must see as it arrived. */
const asTextChunk = (
  sessionId: string,
  update: unknown,
): { readonly run: Omit<Run, 'pieces'>; readonly text: string } | undefined => {
  if (!Predicate.isObject(update)) {
    return undefined;
  }
  const { content, messageId, sessionUpdate, ...rest } = update as Record<string, unknown>;
  if (sessionUpdate !== 'agent_message_chunk' && sessionUpdate !== 'agent_thought_chunk') {
    return undefined;
  }
  // Extra fields (`_meta` links, annotations) may matter to routing: such a chunk is applied immediately.
  if (Object.keys(rest).length > 0 || (messageId !== undefined && typeof messageId !== 'string')) {
    return undefined;
  }
  if (!Predicate.isObject(content)) {
    return undefined;
  }
  const { text, type, ...contentRest } = content as Record<string, unknown>;
  if (type !== 'text' || typeof text !== 'string' || Object.keys(contentRest).length > 0) {
    return undefined;
  }
  return { run: { kind: sessionUpdate, messageId, sessionId }, text };
};

const drop = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget): Buffer | undefined => {
  const buffer = bufferOf(registry, launchTarget);
  if (buffer === undefined) {
    return undefined;
  }
  clearTimeout(buffer.timer);
  buffers.get(registry)?.delete(launchTarget);
  setPendingDrain(registry, launchTarget, undefined);
  return buffer;
};

/** Publish everything buffered for `launchTarget` now, in arrival order, as one snapshot write. */
export const flushBufferedChunks = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget): void => {
  const buffer = drop(registry, launchTarget);
  if (buffer === undefined) {
    return;
  }
  const linked = modifyHarnessSnapshot(registry, launchTarget, current => {
    let snapshot = current;
    const links: { readonly childId: string; readonly parentId: string }[] = [];
    for (const run of buffer.runs) {
      const applied = applyLiveSessionUpdate(snapshot, run.sessionId, {
        content: { text: run.pieces.join(''), type: 'text' },
        sessionUpdate: run.kind,
        ...(run.messageId === undefined ? {} : { messageId: run.messageId }),
      });
      ({ snapshot } = applied);
      if (applied.linked !== undefined) {
        links.push(applied.linked);
      }
    }
    return [links, snapshot];
  });
  for (const link of linked) {
    setSubagentParent(launchTarget, link.childId, link.parentId);
  }
};

/** Drop what is buffered without publishing it (the target's registry is going away). */
export const discardBufferedChunks = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget): void => {
  drop(registry, launchTarget);
};

/**
 * Publish what is buffered when a launch target's mount ends (a Stop right after streaming keeps the text). When the
 * registry is already disposed there is nowhere to publish to: the text is dropped.
 */
export const settleBufferedChunks = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget): void => {
  try {
    flushBufferedChunks(registry, launchTarget);
  } catch {
    discardBufferedChunks(registry, launchTarget);
  }
};

/**
 * Hold `update` for the window when it is a plain text chunk (returns true). Anything else returns false, untouched:
 * the caller applies it, and that write drains whatever is buffered before it.
 */
export const bufferTextChunk = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  update: unknown,
): boolean => {
  const chunk = asTextChunk(sessionId, update);
  if (chunk === undefined) {
    return false;
  }
  const existing = bufferOf(registry, launchTarget);
  const last = existing?.runs.at(-1);
  if (
    existing !== undefined &&
    last !== undefined &&
    last.sessionId === chunk.run.sessionId &&
    last.kind === chunk.run.kind &&
    last.messageId === chunk.run.messageId
  ) {
    last.pieces.push(chunk.text);
    return true;
  }
  const run: Run = { ...chunk.run, pieces: [chunk.text] };
  if (existing !== undefined) {
    existing.runs.push(run);
    return true;
  }
  const byTarget = buffers.get(registry) ?? new Map<AgentLaunchTarget, Buffer>();
  buffers.set(registry, byTarget);
  byTarget.set(launchTarget, {
    runs: [run],
    timer: setTimeout(() => {
      flushBufferedChunks(registry, launchTarget);
    }, STREAM_FLUSH_WINDOW_MS),
  });
  setPendingDrain(registry, launchTarget, () => {
    flushBufferedChunks(registry, launchTarget);
  });
  return true;
};
