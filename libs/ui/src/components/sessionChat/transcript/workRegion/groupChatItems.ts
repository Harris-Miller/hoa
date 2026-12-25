import type { ChatItem, SessionFailureItem } from '@lib/orchestration/harness/sessionUpdateReducer';

import { handoffMarkerId } from '../../../../host/handoffLineage.ts';
import { isLimitFailure } from '../../../../host/sessionFailureRetry.ts';

export type WorkRegion = {
  readonly id: string;
  readonly isLastTurn: boolean;
  /** Last region of its turn: only this one carries the timed label. */
  readonly isLastInTurn: boolean;
  readonly items: readonly ChatItem[];
  readonly kind: 'work_region';
  readonly userMessage: Extract<ChatItem, { kind: 'user_message' }>;
};

/** The region a running prompt is still adding to: last region of the last turn. */
export const isLiveRegion = (region: WorkRegion): boolean => region.isLastTurn && region.isLastInTurn;

type WorkItem = Extract<ChatItem, { kind: 'agent_thought' | 'plan' | 'session_failure' | 'subagent' | 'tool_call' }>;

const isWork = (item: ChatItem): item is WorkItem =>
  item.kind === 'tool_call' ||
  item.kind === 'plan' ||
  item.kind === 'agent_thought' ||
  item.kind === 'subagent' ||
  item.kind === 'session_failure';

type SegmentItem = Exclude<WorkItem, { kind: 'subagent' }>;

const isSegmentItem = (item: ChatItem): item is SegmentItem => isWork(item) && item.kind !== 'subagent';

/** Consecutive Work items of a region between dividers; `id` is its first item's. */
export type WorkSegment = {
  readonly id: string;
  readonly items: readonly SegmentItem[];
  readonly kind: 'work_segment';
};

/**
 * Interim agent messages, subagents and any other non-Work item split a region and render on their own, as does a
 * usage-limit failure (Work, but never hidden inside a collapsible segment).
 */
type SegmentDivider = Exclude<ChatItem, SegmentItem> | SessionFailureItem;

/** Split a region's items into Work segments, with dividers between them. */
export const splitWorkSegments = (items: readonly ChatItem[]): readonly (SegmentDivider | WorkSegment)[] =>
  items.reduce<(SegmentDivider | WorkSegment)[]>((out, item) => {
    if (!isSegmentItem(item) || isLimitFailure(item)) return [...out, item];
    const last = out.at(-1);
    if (last?.kind === 'work_segment') return [...out.slice(0, -1), { ...last, items: [...last.items, item] }];
    return [...out, { id: item.id, items: [item], kind: 'work_segment' }];
  }, []);

const SEGMENT_KIND_NOUNS: readonly (readonly [SegmentItem['kind'], string])[] = [
  ['tool_call', 'tool call'],
  ['agent_thought', 'thought'],
  ['plan', 'plan'],
  ['session_failure', 'failure'],
];

/** Per-kind Work item counts, e.g. `3 tool calls, 1 thought`; zero counts left out. */
export const workSegmentLabel = (segment: WorkSegment): string =>
  SEGMENT_KIND_NOUNS.flatMap(([kind, noun]) => {
    const count = segment.items.filter(item => item.kind === kind).length;
    return count === 0 ? [] : [`${String(count)} ${noun}${count === 1 ? '' : 's'}`];
  }).join(', ');

/** One-line preview of an agent thought's text: first non-empty line, markdown marks stripped. */
export const thoughtPreviewText = (text: string): string =>
  text
    .split('\n')
    .map(line => line.trim())
    .find(line => line.length > 0)
    ?.replace(/^[#>\s-]+|[*`]/g, '') ?? '';

/** One-line preview of an agent thought (first non-empty line, markdown marks stripped) or plan (progress). */
export const workItemPreviewText = (item: Extract<ChatItem, { kind: 'agent_thought' | 'plan' }>): string =>
  item.kind === 'plan'
    ? `Plan · ${String(item.entries.filter(entry => entry.status === 'completed').length)}/${String(item.entries.length)} completed`
    : thoughtPreviewText(item.text);

/** Cut a turn body into runs separated by (and including, as singleton runs) Elicitation summaries. */
const splitAtSummaries = (body: readonly ChatItem[]): readonly (readonly ChatItem[])[] =>
  body.reduce<ChatItem[][]>(
    (runs, item) => {
      if (item.kind === 'elicitation_summary') return [...runs, [item], []];
      runs.at(-1)!.push(item);
      return runs;
    },
    [[]],
  );

/**
 * Index of the run's last Work item that belongs in its region, or -1 for none. A failure after the final agent
 * message (replay) must not swallow that answer into the region.
 */
const regionEnd = (run: readonly ChatItem[]): number => {
  const lastWork = run.findLastIndex(isWork);
  const lastNonFailureWork = run.findLastIndex(item => isWork(item) && item.kind !== 'session_failure');
  const answerBeforeFailure =
    lastNonFailureWork < lastWork &&
    run.slice(lastNonFailureWork + 1, lastWork).some(item => item.kind === 'agent_message');
  return answerBeforeFailure ? lastNonFailureWork : lastWork;
};

const groupTurn = (
  userMessage: WorkRegion['userMessage'],
  body: readonly ChatItem[],
  isLastTurn: boolean,
): readonly (ChatItem | WorkRegion)[] => {
  const runs = splitAtSummaries(body);
  const ends = runs.map(regionEnd);
  const lastRegionRun = ends.findLastIndex(end => end !== -1);
  return runs.flatMap<ChatItem | WorkRegion>((run, index) => {
    const end = ends[index];
    if (end === -1) return run;
    const region: WorkRegion = {
      id: run.find(isWork)!.id,
      isLastInTurn: index === lastRegionRun,
      isLastTurn,
      items: run.slice(0, end + 1),
      kind: 'work_region',
      userMessage,
    };
    return [region, ...run.slice(end + 1)];
  });
};

/** Agent "wait" calls (`kind: other`, title `wait`) are noise: hidden from the chat, still in the transcript. */
export const isWaitToolCall = (item: ChatItem): boolean =>
  item.kind === 'tool_call' && item.toolKind === 'other' && item.title === 'wait';

/** A Hub `spawn_subagent` / `wait_subagent` call whose result became a Subagent row (ADR 0013): the call itself is noise. */
export const isFoldedSubagentToolCall = (item: ChatItem): boolean =>
  item.kind === 'tool_call' && item.subagentResults !== undefined;

/**
 * A whole turn whose `submit_handoff` call the Harness accepted, shown as one expandable row. The agent's transcript is
 * untouched: this is only how it is displayed.
 */
export type HandoffMarker = {
  readonly document: string;
  readonly id: string;
  readonly kind: 'handoff_marker';
};

const isAcceptedHandoffCall = (
  item: ChatItem,
): item is Extract<ChatItem, { kind: 'tool_call' }> & { readonly handoffDocument: string } =>
  item.kind === 'tool_call' && item.handoffAccepted === true && item.handoffDocument !== undefined;

/** A steering message joins the in-flight turn; only another message ends it. */
const isTurnHead = (item: ChatItem): boolean => item.kind === 'user_message' && item.steering !== true;

/**
 * The turn of each accepted `submit_handoff` call as `[start, end)`: from its user prompt to the next one. A call with
 * no prompt before it (a replay that lacks it) is not enough evidence, so its turn stays as it is.
 */
const handoffTurns = (
  items: readonly ChatItem[],
): ReadonlyMap<number, { readonly end: number; readonly marker: HandoffMarker }> => {
  const turns = new Map<number, { end: number; marker: HandoffMarker }>();
  items.forEach((item, index) => {
    if (!isAcceptedHandoffCall(item)) return;
    const start = items.findLastIndex((candidate, i) => i < index && isTurnHead(candidate));
    if (start === -1 || turns.has(start)) return;
    const next = items.findIndex((candidate, i) => i > index && isTurnHead(candidate));
    turns.set(start, {
      end: next === -1 ? items.length : next,
      marker: { document: item.handoffDocument, id: handoffMarkerId(item.toolCallId), kind: 'handoff_marker' },
    });
  });
  return turns;
};

/** Wrap each turn's items up to its last work item in a WorkRegion; the rest stays flat. */
export const groupChatItems = (items: readonly ChatItem[]): readonly (ChatItem | HandoffMarker | WorkRegion)[] => {
  const out: (ChatItem | HandoffMarker | WorkRegion)[] = [];
  const lastTurnStart = items.findLastIndex(item => item.kind === 'user_message');
  const handoffs = handoffTurns(items);
  let i = 0;
  while (i < items.length) {
    const handoff = handoffs.get(i);
    if (handoff === undefined) {
      const head = items[i];
      out.push(head);
      i += 1;
      if (head.kind === 'user_message') {
        let end = i;
        while (end < items.length && items[end].kind !== 'user_message') end += 1;
        out.push(...groupTurn(head, items.slice(i, end), i - 1 === lastTurnStart));
        i = end;
      }
    } else {
      out.push(handoff.marker);
      i = handoff.end;
    }
  }
  return out;
};
