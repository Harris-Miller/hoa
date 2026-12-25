/** Pure reducer turning ACP `session/update` payloads into ordered chat items. */

import type { CursorUpdate, SessionFailure, SessionFailureAction, SessionFailureSeverity } from '@lib/effect-acp';
import { isSessionFailureAction, isSessionFailureSeverity } from '@lib/effect-acp';

import { knownLaunchTarget } from './agentLaunchTarget.ts';
import { isSkillCommand, sessionFailureOf } from './airMeta.ts';
import {
  IMAGE_EXT_RE,
  isAllowedImageMimeType,
  isImageLikeResourceLink,
  mimeTypeForDataImageHref,
  mimeTypeForImagePath,
} from './composerImageAttachment.ts';
import { filesystemMentionMarkdown, findMarkdownLinks } from './draftToContentBlocks.ts';
import { handoffDocumentOf, isHandoffAccepted, isHubSubmitHandoffTitle } from './handoffToolCall.ts';
import { isRecord } from './isRecord.ts';
import { optString, withoutUndefined } from './optionalFields.ts';
import type { SessionUsage } from './sessionUsage.ts';
import { generatedBlockRanges } from './stripEmbeddedContextBlocks.ts';
import { isHubSubagentToolTitle, opensSubagentReport, parseSubagentResults } from './subagentResult.ts';
import type { KnownSubagentResult } from './subagentResult.ts';
import { WINDOWS_DRIVE } from './windowsDrive.ts';

export type PlanEntry = {
  readonly content: string;
  readonly priority?: string;
  readonly status?: string;
};

export type AvailableCommand = {
  readonly description?: string;
  readonly isSkill: boolean;
  readonly name: string;
};

/** Slim image ref on a local/optimistic user_message (not full Prompt base64). */
export type UserMessageImageRef = {
  readonly mimeType: string;
  readonly name?: string;
  readonly previewDataUrl?: string;
  readonly uri?: string;
};

/** ACP `ToolKind`. */
const TOOL_KINDS = [
  'read',
  'edit',
  'delete',
  'move',
  'search',
  'execute',
  'think',
  'fetch',
  'switch_mode',
  'other',
] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];
const isToolKind = (value: unknown): value is ToolKind => TOOL_KINDS.includes(value as ToolKind);

/** Client-measured turn timing (epoch ms) on a locally submitted user_message. */
export type TurnTiming = {
  readonly acceptance?: { readonly commandId: string; readonly draftVersion: number };
  readonly endedAt?: number;
  readonly startedAt?: number;
};

export type ChatItem =
  | {
      readonly command?: string;
      /** The document of a Hub `submit_handoff` call (from its input); with `handoffAccepted` it collapses the turn. */
      readonly handoffDocument?: string;
      /** The result says the Harness accepted the `submit_handoff` document. */
      readonly handoffAccepted?: true;
      readonly id: string;
      readonly kind: 'tool_call';
      readonly locationPath?: string;
      /** Absolute path of the plan file named by a Claude `ExitPlanMode` call (`rawInput.planFilePath`). */
      readonly planFilePath?: string;
      readonly resultText?: string;
      readonly status: string;
      /** Subagent results of a Hub `spawn_subagent` / `wait_subagent` call (ADR 0013); non-empty folds the row into the Subagent row. */
      readonly subagentResults?: readonly KnownSubagentResult[];
      readonly title: string;
      readonly toolCallId: string;
      readonly toolKind?: ToolKind;
    }
  | { readonly entries: readonly PlanEntry[]; readonly id: string; readonly kind: 'plan' }
  | (TurnTiming & {
      readonly id: string;
      readonly images?: readonly UserMessageImageRef[];
      readonly kind: 'user_message';
      /** Sent via `_session/steering` into an in-flight turn (no turn timing of its own). */
      readonly steering?: true;
      readonly text: string;
    })
  | { readonly id: string; readonly kind: 'agent_message'; readonly text: string; readonly fromWire?: true }
  | { readonly id: string; readonly kind: 'agent_thought'; readonly text: string }
  | (ElicitationSummary & { readonly id: string; readonly kind: 'elicitation_summary' })
  /** Row for a spawned child; live fields come from `BackendHarnessSnapshot.subagents[subagentSessionId]`. */
  | { readonly id: string; readonly kind: 'subagent'; readonly subagentSessionId: string }
  | InterSessionMessage
  | RequestErrorItem
  | SessionFailureItem;

/** AIR Session failure row; `id` is the failure id, a higher `revision` replaces the row in place. */
export type SessionFailureItem = {
  /** Known actions only, deduped, in the order the agent sent them. */
  readonly actions: readonly SessionFailureAction[];
  readonly category: string;
  readonly details?: string;
  readonly id: string;
  readonly kind: 'session_failure';
  readonly reason?: string;
  readonly revision: number;
  readonly severity: SessionFailureSeverity;
  readonly title: string;
};

/** The Agent's error response to a Client→Agent request for this Session (`method` is the request it answered). */
export type RequestErrorItem = {
  readonly code: number;
  readonly details?: string;
  readonly id: string;
  readonly kind: 'request_error';
  readonly message: string;
  readonly method: string;
};

/** Directed message between sessions (ACP `session_message`); never a user prompt or tool call. */
export type InterSessionMessage = {
  readonly id: string;
  readonly kind: 'inter_session_message';
  readonly messageId: string;
  readonly recipientMessageId?: string;
  readonly recipientSessionId?: string;
  readonly senderMessageId?: string;
  readonly senderSessionId?: string;
  readonly text: string;
};

export type ElicitationSummaryRow = {
  readonly caption: string | undefined;
  readonly label: string;
  readonly note: string | undefined;
  readonly value: string;
};

export type ElicitationSummary = {
  readonly message: string;
  readonly rows: readonly ElicitationSummaryRow[];
};

export type SessionTranscript = {
  readonly items: readonly ChatItem[];
  readonly cursors: ReadonlyMap<string, { readonly anchor: CursorUpdate['anchor']; readonly rewindable: boolean }>;
  readonly messageIndices: ReadonlyMap<string, number>;
  readonly toolCallIndices: ReadonlyMap<string, number>;
};

const isTextBlock = (block: unknown): block is { readonly text: string; readonly type: 'text' } => {
  if (!isRecord(block)) {
    return false;
  }
  return block.type === 'text' && typeof block.text === 'string';
};

const extractTextFromContent = (content: unknown): string | undefined => {
  if (isTextBlock(content)) {
    return content.text;
  }

  if (!Array.isArray(content)) {
    return undefined;
  }

  const parts = content
    .map(block => {
      if (isTextBlock(block)) {
        return block.text;
      }
      if (isRecord(block) && block.type === 'content' && isTextBlock(block.content)) {
        return block.content.text;
      }
      return undefined;
    })
    .filter((text): text is string => text !== undefined);

  return parts.length > 0 ? parts.join('\n') : undefined;
};

const resourceLinkToImageRef = (block: unknown): undefined | UserMessageImageRef => {
  if (!isImageLikeResourceLink(block) || !isRecord(block)) {
    return undefined;
  }
  const uri = typeof block.uri === 'string' ? block.uri : undefined;
  const name = typeof block.name === 'string' ? block.name : undefined;
  const mimeFromField = typeof block.mimeType === 'string' ? block.mimeType : undefined;
  const mimeType =
    mimeFromField ??
    (name !== undefined ? mimeTypeForImagePath(name) : undefined) ??
    (uri !== undefined ? mimeTypeForImagePath(uri) : undefined) ??
    'image/png';
  return { mimeType, name, uri };
};

const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * A replayed Filesystem Mention sent as a structured block, as the Markdown link it was typed as. Only the uri is
 * kept: embedded file content is never copied into the transcript. Image links are lifted to image refs instead.
 */
const mentionLinkOf = (block: unknown): string | undefined => {
  if (!isRecord(block)) {
    return undefined;
  }
  let uri: unknown;
  let name: unknown;
  if (block.type === 'resource' && isRecord(block.resource)) {
    ({ uri } = block.resource);
  } else if (block.type === 'resource_link' && !isImageLikeResourceLink(block)) {
    ({ name, uri } = block);
  }
  if (typeof uri !== 'string' || !uri.startsWith('file://')) {
    return undefined;
  }
  const basename = uri.replace(/\/+$/, '').split('/').pop() ?? uri;
  const label = typeof name === 'string' && name.length > 0 ? name : safeDecode(basename);
  const href = uri.replaceAll('(', '%28').replaceAll(')', '%29');
  return filesystemMentionMarkdown(label.replaceAll('[', '(').replaceAll(']', ')'), href);
};

const userTextFromContent = (content: unknown): string | undefined => {
  // Blocks of one prompt join like replayed chunks do: nothing is inserted between them.
  const parts = (Array.isArray(content) ? (content as unknown[]) : [content]).flatMap(
    block => mentionLinkOf(block) ?? extractTextFromContent([block]) ?? [],
  );
  return parts.length > 0 ? parts.join('') : undefined;
};

/**
 * ACP `type: "image"` ContentBlock → transcript ref with inline preview. An unsupported or data-less image keeps a ref
 * without one, so Edit from here refuses (or re-reads its file) rather than rewinding the image away.
 */
const imageContentToImageRef = (block: unknown): undefined | UserMessageImageRef => {
  if (!isRecord(block) || block.type !== 'image') {
    return undefined;
  }
  const mimeType = typeof block.mimeType === 'string' ? block.mimeType : 'application/octet-stream';
  const uri = typeof block.uri === 'string' ? block.uri : undefined;
  const basename = uri?.split(/[/\\]/).pop()?.split('?')[0];
  const name = basename !== undefined && basename.length > 0 ? basename : undefined;
  const previewDataUrl =
    typeof block.data === 'string' && block.data.length > 0 && isAllowedImageMimeType(mimeType)
      ? `data:${mimeType};base64,${block.data}`
      : undefined;
  return {
    mimeType,
    ...(previewDataUrl !== undefined ? { previewDataUrl } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(uri !== undefined ? { uri } : {}),
  };
};

const contentBlockToImageRef = (block: unknown): undefined | UserMessageImageRef =>
  imageContentToImageRef(block) ?? resourceLinkToImageRef(block);

export const extractImageRefsFromContent = (content: unknown): readonly UserMessageImageRef[] => {
  const single = contentBlockToImageRef(content);
  if (single !== undefined) {
    return [single];
  }

  if (!Array.isArray(content)) {
    return [];
  }

  return content.flatMap(block => {
    const ref = contentBlockToImageRef(block);
    return ref === undefined ? [] : [ref];
  });
};

/**
 * Agents often rewrite image attaches as markdown on `session/load`:
 * `[@name](file://…ext)` or `[@name](data:image/…;base64,…)`.
 * Lift those into image refs and strip them from transcript text.
 */
const liftImageMarkdownLinks = (
  text: string,
  replayPrefix?: string,
): { readonly images: readonly UserMessageImageRef[]; readonly text: string } => {
  const links = findMarkdownLinks(text);
  if (links.length === 0) {
    return { images: [], text };
  }

  // A generated wrapper may span several replay chunks. Leave its links in the text for recall to strip.
  const generated = replayPrefix === undefined ? [] : generatedBlockRanges(replayPrefix + text, true);
  const offset = replayPrefix?.length ?? 0;
  const imageLinks = links.filter(
    link =>
      ((link.href.startsWith('file://') && IMAGE_EXT_RE.test(link.href)) ||
        mimeTypeForDataImageHref(link.href) !== undefined) &&
      !generated.some(([start, end]) => offset + link.start >= start && offset + link.start < end),
  );
  if (imageLinks.length === 0) {
    return { images: [], text };
  }

  // Only the space around a removed link is closed up: the rest is the prompt as typed (indentation, code blocks).
  let nextText = text;
  for (const link of [...imageLinks].reverse()) {
    const before = nextText.slice(0, link.start);
    const after = nextText.slice(link.end);
    nextText = before + (before === '' || /\s$/.test(before) ? after.replace(/^[ \t]+/, '') : after);
  }

  const images = imageLinks.map(link => {
    const dataMime = mimeTypeForDataImageHref(link.href);
    const mimeType = dataMime ?? mimeTypeForImagePath(link.href) ?? 'image/png';
    const label = link.label.startsWith('@') ? link.label.slice(1) : link.label;
    const name = label.length > 0 ? label : undefined;
    if (dataMime !== undefined) {
      return { mimeType, name, previewDataUrl: link.href, uri: link.href };
    }
    return { mimeType, name, uri: link.href };
  });

  return {
    images,
    text: nextText.replace(/^(?:[ \t]*\n)+/, '').trimEnd(),
  };
};

const appendUserMessageChunk = (
  transcript: SessionTranscript,
  messageId: string | undefined,
  text: string | undefined,
  images: readonly UserMessageImageRef[],
): SessionTranscript => {
  const hasText = text !== undefined && text.length > 0;
  const hasImages = images.length > 0;
  if (!hasText && !hasImages) {
    return transcript;
  }

  if (messageId !== undefined) {
    const existingIndex = transcript.messageIndices.get(messageId);
    if (existingIndex !== undefined) {
      const existing = transcript.items[existingIndex];
      if (existing.kind === 'user_message') {
        const items = [...transcript.items];
        items[existingIndex] = {
          ...existing,
          images: hasImages ? [...(existing.images ?? []), ...images] : existing.images,
          text: hasText ? `${existing.text}${text}` : existing.text,
        };
        return { ...transcript, items };
      }
    }
  }

  // Image-only follow-up without messageId (session/load): merge onto trailing user_message.
  if (!hasText && hasImages) {
    const last = transcript.items.at(-1);
    if (last?.kind === 'user_message') {
      const items = [...transcript.items];
      items[items.length - 1] = {
        ...last,
        images: [...(last.images ?? []), ...images],
      };
      return { ...transcript, items };
    }
  }

  const id = messageId ?? crypto.randomUUID();
  const items = [
    ...transcript.items,
    {
      id,
      kind: 'user_message' as const,
      text: text ?? '',
      ...(hasImages ? { images } : {}),
    },
  ];
  const messageIndices =
    messageId === undefined
      ? transcript.messageIndices
      : new Map(transcript.messageIndices).set(messageId, items.length - 1);

  return { ...transcript, items, messageIndices };
};

const extractRawInputCommand = (rawInput: unknown): string | undefined => {
  if (!isRecord(rawInput) || typeof rawInput.command !== 'string') {
    return undefined;
  }
  return rawInput.command;
};

/** Only a non-empty absolute string counts; anything else is ignored so it never clears a stored path. */
const extractPlanFilePath = (rawInput: unknown): string | undefined => {
  if (!isRecord(rawInput) || typeof rawInput.planFilePath !== 'string') {
    return undefined;
  }
  const path = rawInput.planFilePath;
  return path.startsWith('/') || WINDOWS_DRIVE.test(path) ? path : undefined;
};

/** Spreads `{ subagentResults }`, or nothing when absent (exactOptionalPropertyTypes forbids an explicit `undefined`). */
const withSubagentResults = (results: readonly KnownSubagentResult[] | undefined) =>
  results === undefined ? {} : { subagentResults: results };

/** Spreads `{ planFilePath }`, or nothing when absent (exactOptionalPropertyTypes forbids an explicit `undefined`). */
const withPlanFilePath = (planFilePath: string | undefined) => (planFilePath === undefined ? {} : { planFilePath });

/** Path of the first location only; tool_call titles link a single file. */
const extractLocationPath = (locations: unknown): string | undefined => {
  if (!Array.isArray(locations)) {
    return undefined;
  }
  const [first] = locations as unknown[];
  if (typeof first === 'string') {
    return first;
  }
  return isRecord(first) && typeof first.path === 'string' ? first.path : undefined;
};

const appendMessageChunk = (
  transcript: SessionTranscript,
  kind: 'agent_message' | 'agent_thought' | 'user_message',
  messageId: string | undefined,
  text: string,
): SessionTranscript => {
  if (messageId !== undefined) {
    const existingIndex = transcript.messageIndices.get(messageId);
    if (existingIndex !== undefined) {
      const existing = transcript.items[existingIndex];
      if (existing.kind === kind) {
        const items = [...transcript.items];
        items[existingIndex] = { ...existing, text: `${existing.text}${text}` };
        return { ...transcript, items };
      }
    }
  }

  // v1 messageId is optional: consecutive agent/thought stream chunks append to the trailing item.
  if (kind !== 'user_message') {
    const last = transcript.items.at(-1);
    if (last?.kind === kind) {
      const items = [...transcript.items];
      items[items.length - 1] = { ...last, text: `${last.text}${text}` };
      const messageIndices =
        messageId !== undefined && !transcript.messageIndices.has(messageId)
          ? new Map(transcript.messageIndices).set(messageId, items.length - 1)
          : transcript.messageIndices;
      return { ...transcript, items, messageIndices };
    }
  }

  const id = messageId ?? crypto.randomUUID();
  const items = [
    ...transcript.items,
    { id, kind, text, ...(messageId !== undefined && kind !== 'agent_thought' ? { fromWire: true as const } : {}) },
  ];
  const messageIndices =
    messageId === undefined
      ? transcript.messageIndices
      : new Map(transcript.messageIndices).set(messageId, items.length - 1);

  return { ...transcript, items, messageIndices };
};

/** Cross-transcript refs: a conflicting repeat means the link is ambiguous, so it is dropped. */
const mergeRef = (existing: string | undefined, incoming: string | undefined): string | undefined =>
  existing === undefined ? incoming : incoming === undefined || incoming === existing ? existing : undefined;

const refFields = (update: Readonly<Record<string, unknown>>) => ({
  recipientMessageId: optString(update.recipientMessageId),
  recipientSessionId: optString(update.recipientSessionId ?? update.recipient),
  senderMessageId: optString(update.senderMessageId),
  senderSessionId: optString(update.senderSessionId ?? update.sender),
});

/** Upsert by `messageId` within this transcript; `append` adds a chunk's text instead of replacing it. */
const upsertInterSessionMessage = (
  transcript: SessionTranscript,
  update: Readonly<Record<string, unknown>>,
  append: boolean,
): SessionTranscript => {
  const messageId = optString(update.messageId);
  if (messageId === undefined) {
    return transcript;
  }
  const text = extractTextFromContent(update.content) ?? '';
  const refs = refFields(update);
  const index = transcript.messageIndices.get(messageId);
  const existing = index === undefined ? undefined : transcript.items[index];
  if (index !== undefined && existing?.kind === 'inter_session_message') {
    const items = [...transcript.items];
    items[index] = withoutUndefined({
      ...existing,
      recipientMessageId: mergeRef(existing.recipientMessageId, refs.recipientMessageId),
      recipientSessionId: refs.recipientSessionId ?? existing.recipientSessionId,
      senderMessageId: mergeRef(existing.senderMessageId, refs.senderMessageId),
      senderSessionId: refs.senderSessionId ?? existing.senderSessionId,
      text: append ? `${existing.text}${text}` : text.length > 0 ? text : existing.text,
    });
    return { ...transcript, items };
  }
  const items = [
    ...transcript.items,
    withoutUndefined({
      id: messageId,
      kind: 'inter_session_message' as const,
      messageId,
      ...refs,
      text,
    }),
  ];
  return { ...transcript, items, messageIndices: new Map(transcript.messageIndices).set(messageId, items.length - 1) };
};

/**
 * Text found in an ACP `rawOutput`: a string (JSON-stringified payloads are parsed), `{ text }`, `{ content }`, an
 * array of those, or a serde-style externally-tagged object (`{ "Ok": { content: [...] } }`), a few levels deep.
 */
const textFromRawOutput = (raw: unknown, depth = 0): string | undefined => {
  if (typeof raw === 'string') {
    if (depth <= 5 && /^\s*["{[]/.test(raw)) {
      try {
        return textFromRawOutput(JSON.parse(raw), depth + 1) ?? raw;
      } catch {
        return raw;
      }
    }
    return raw;
  }
  if (depth > 5) {
    return undefined;
  }
  if (Array.isArray(raw)) {
    const parts = raw.map(part => textFromRawOutput(part, depth + 1)).filter(part => part !== undefined);
    return parts.length > 0 ? parts.join('\n') : undefined;
  }
  if (isRecord(raw)) {
    if (typeof raw.text === 'string') {
      return raw.text;
    }
    if ('content' in raw) {
      return textFromRawOutput(raw.content, depth + 1);
    }
    if (raw.result !== undefined && raw.result !== null) {
      return textFromRawOutput(raw.result, depth + 1);
    }
    const values = Object.values(raw);
    return values.length === 1 ? textFromRawOutput(values[0], depth + 1) : undefined;
  }
  return undefined;
};

/**
 * The Subagent results a Hub `spawn_subagent` / `wait_subagent` update carries (none for any other tool call). Codex
 * replays an MCP result only as `rawOutput`, so that is read when `content` has no text.
 */
const subagentResultsOf = (
  title: string,
  update: Record<string, unknown>,
): readonly KnownSubagentResult[] | undefined => {
  if (!isHubSubagentToolTitle(title)) {
    return undefined;
  }
  const text = extractTextFromContent(update.content) ?? textFromRawOutput(update.rawOutput);
  // Only results the restore can act on: a skipped one keeps its generic row.
  const results = (text === undefined ? [] : parseSubagentResults(text)).flatMap(result => {
    const launchTarget = knownLaunchTarget(result.launchTarget);
    return launchTarget === undefined ? [] : [{ ...result, launchTarget }];
  });
  return results.length > 0 ? results : undefined;
};

/** Spreads the `submit_handoff` evidence an update carries (accepted result, input document); empty for any other tool. */
const handoffEvidenceOf = (title: string, update: Record<string, unknown>, status: string | undefined) => {
  if (!isHubSubmitHandoffTitle(title)) {
    return {};
  }
  const document = handoffDocumentOf(update.rawInput);
  const accepted = isHandoffAccepted(
    extractTextFromContent(update.content) ?? textFromRawOutput(update.rawOutput),
    status,
  );
  return {
    ...(document === undefined ? {} : { handoffDocument: document }),
    ...(accepted ? { handoffAccepted: true as const } : {}),
  };
};

/** Insert the `subagent` row once per child id (replayed spawns never duplicate). */
export const upsertSubagentChatItem = (transcript: SessionTranscript, subagentSessionId: string): SessionTranscript => {
  const id = `subagent:${subagentSessionId}`;
  return transcript.items.some(item => item.kind === 'subagent' && item.subagentSessionId === subagentSessionId)
    ? transcript
    : { ...transcript, items: [...transcript.items, { id, kind: 'subagent', subagentSessionId }] };
};

/**
 * Add the failure row, or replace the row with the same id when `failure.revision` is higher (position kept). Equal /
 * lower revisions are ignored, so a failure delivered twice (update and prompt response) stays one row.
 */
export const upsertSessionFailure = (transcript: SessionTranscript, failure: SessionFailure): SessionTranscript => {
  const item: SessionFailureItem = {
    actions: [...new Set(failure.actions)].filter(isSessionFailureAction),
    category: failure.category,
    ...withoutUndefined({ details: failure.details ?? undefined, reason: failure.reason ?? undefined }),
    id: failure.id,
    kind: 'session_failure',
    revision: failure.revision,
    severity: isSessionFailureSeverity(failure.severity) ? failure.severity : 'warning',
    title: failure.title,
  };
  const index = transcript.items.findIndex(existing => existing.kind === 'session_failure' && existing.id === item.id);
  if (index === -1) {
    return { ...transcript, items: [...transcript.items, item] };
  }
  const existing = transcript.items[index];
  if (existing?.kind !== 'session_failure' || existing.revision >= item.revision) {
    return transcript;
  }
  return { ...transcript, items: transcript.items.map((entry, i) => (i === index ? item : entry)) };
};

const parsePlanEntries = (value: unknown): readonly PlanEntry[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap(entry => {
    if (!isRecord(entry) || typeof entry.content !== 'string') {
      return [];
    }
    return [
      {
        content: entry.content,
        priority: typeof entry.priority === 'string' ? entry.priority : undefined,
        status: typeof entry.status === 'string' ? entry.status : undefined,
      },
    ];
  });
};

export const parseUsageUpdate = (update: unknown): SessionUsage | undefined => {
  if (!isRecord(update) || update.sessionUpdate !== 'usage_update') {
    return undefined;
  }

  if (typeof update.used !== 'number' || typeof update.size !== 'number') {
    return undefined;
  }

  const cost =
    isRecord(update.cost) && typeof update.cost.amount === 'number' && typeof update.cost.currency === 'string'
      ? { amount: update.cost.amount, currency: update.cost.currency }
      : undefined;

  return {
    cost,
    size: update.size,
    used: update.used,
  };
};

export const parseAvailableCommands = (value: unknown): readonly AvailableCommand[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap(command => {
    if (!isRecord(command) || typeof command.name !== 'string') {
      return [];
    }
    return [
      {
        description: typeof command.description === 'string' ? command.description : undefined,
        isSkill: isSkillCommand(command),
        name: command.name,
      },
    ];
  });
};

export const emptySessionTranscript = (): SessionTranscript => ({
  items: [],
  cursors: new Map(),
  messageIndices: new Map(),
  toolCallIndices: new Map(),
});

export const resolveCursorPosition = (transcript: SessionTranscript, cursorId: string): number | undefined => {
  const anchor = transcript.cursors.get(cursorId)?.anchor;
  if (!anchor) return undefined;
  const index =
    anchor.type === 'tool_call'
      ? transcript.toolCallIndices.get(anchor.toolCallId)
      : anchor.type === 'user_message' || anchor.type === 'agent_message' || anchor.type === 'agent_thought'
        ? transcript.messageIndices.get(anchor.messageId)
        : undefined;
  return index === undefined ? undefined : index + (anchor.position === 'after' ? 1 : 0);
};

/** Position of a cursor the agent marked rewindable and the transcript can resolve; else undefined. */
export const rewindablePosition = (transcript: SessionTranscript, cursorId: string): number | undefined =>
  transcript.cursors.get(cursorId)?.rewindable === true ? resolveCursorPosition(transcript, cursorId) : undefined;

/** Item kinds a cursor can anchor to; removing one of these is a visible loss beyond the rewound message itself. */
const isCursorEntity = (item: ChatItem | undefined): boolean =>
  item?.kind === 'user_message' ||
  item?.kind === 'agent_message' ||
  item?.kind === 'agent_thought' ||
  item?.kind === 'tool_call';

/**
 * The rewindable cursor whose position is this user message's own boundary: at its index, or earlier only across rows
 * no cursor can anchor to (the live prompt's cursor sits `after` the previous entity). A cursor further back would
 * also remove the earlier entities between it and the message, so it is never returned.
 */
export const rewindCursorForUserMessage = (transcript: SessionTranscript, itemIndex: number): string | undefined => {
  if (transcript.items[itemIndex]?.kind !== 'user_message') return undefined;
  let floor = -1;
  for (let i = itemIndex - 1; i >= 0; i -= 1) {
    if (isCursorEntity(transcript.items[i])) {
      floor = i;
      break;
    }
  }
  let best: string | undefined;
  let bestPosition = -1;
  for (const id of transcript.cursors.keys()) {
    const position = rewindablePosition(transcript, id);
    if (position !== undefined && position <= itemIndex && position > floor && position > bestPosition) {
      best = id;
      bestPosition = position;
    }
  }
  return best;
};

/** The user message `itemId` and its Rewind cursor, when it has one. */
export const rewindCursorForItem = (transcript: SessionTranscript, itemId: string) => {
  const index = transcript.messageIndices.get(itemId) ?? transcript.items.findIndex(item => item.id === itemId);
  const item = transcript.items[index];
  if (item?.kind !== 'user_message') return undefined;
  const cursorId = rewindCursorForUserMessage(transcript, index);
  return cursorId === undefined ? undefined : { cursorId, item };
};

/**
 * The wire messageId a "Fork from here" on this agent item must target: consecutive agent chunks with different ids
 * merge into one item, and the fork must include all of its text, so the LAST id recorded for the item wins.
 */
export const forkMessageIdForItem = (transcript: SessionTranscript, itemId: string): string | undefined => {
  const index = transcript.messageIndices.get(itemId);
  if (index === undefined) return undefined;
  let last: string | undefined;
  for (const [messageId, i] of transcript.messageIndices) if (i === index) last = messageId;
  return last;
};

/** How many wire message ids merged into the item at `index` (more than one: its text is no single id's text). */
export const wireMessageIdCount = (transcript: SessionTranscript, index: number): number => {
  let count = 0;
  for (const i of transcript.messageIndices.values()) if (i === index) count += 1;
  return count;
};

export const trimTranscriptToCursor = (transcript: SessionTranscript, cursorId: string): SessionTranscript => {
  const index = rewindablePosition(transcript, cursorId);
  if (index === undefined) return transcript;
  const items = transcript.items.slice(0, index);
  const messageIndices = new Map([...transcript.messageIndices].filter(([, i]) => i < index));
  const toolCallIndices = new Map([...transcript.toolCallIndices].filter(([, i]) => i < index));
  const trimmed = { ...transcript, items, messageIndices, toolCallIndices };
  // Keep a cursor whose anchor survives (a sibling `after` the last kept entity is still a valid boundary).
  const cursors = new Map([...transcript.cursors].filter(([id]) => resolveCursorPosition(trimmed, id) !== undefined));
  return { ...transcript, items, messageIndices, toolCallIndices, cursors };
};

const FINISHED_TOOL_STATUSES = new Set(['cancelled', 'completed', 'failed']);

/** Preemptive Prompt turn cancel: mark non-finished tool calls cancelled. */
export const markNonFinishedToolCallsCancelled = (transcript: SessionTranscript): SessionTranscript => ({
  ...transcript,
  items: transcript.items.map(item => {
    if (item.kind !== 'tool_call' || FINISHED_TOOL_STATUSES.has(item.status)) {
      return item;
    }
    return { ...item, status: 'cancelled' };
  }),
});

/** Patch timing stamps onto one user_message; other items and missing ids unchanged. */
export const stampUserMessageTiming = (
  transcript: SessionTranscript,
  id: string,
  patch: TurnTiming,
): SessionTranscript => ({
  ...transcript,
  items: transcript.items.map(item => (item.id === id && item.kind === 'user_message' ? { ...item, ...patch } : item)),
});

/** A Harness-sent Subagent report's text is verbatim: lifting would strip image links from its echoed task or body. */
const liftUserText = (text: string, verbatim: boolean, replayPrefix?: string) =>
  verbatim ? { images: [] as const, text } : liftImageMarkdownLinks(text, replayPrefix);

export const appendUserChatMessage = (
  transcript: SessionTranscript,
  text: string,
  images?: readonly UserMessageImageRef[],
  options?: { readonly steering?: true },
): SessionTranscript => {
  // Same lift as session/load `user_message_chunk`: `@` image markdown → top thumbnails (not for a Subagent report).
  const lifted = liftUserText(text, opensSubagentReport(text));
  const mergedImages = [...(images ?? []), ...lifted.images];
  const steering = options?.steering;
  if (mergedImages.length === 0 && steering === undefined) {
    return appendMessageChunk(transcript, 'user_message', undefined, lifted.text);
  }
  const id = crypto.randomUUID();
  return {
    ...transcript,
    items: [
      ...transcript.items,
      {
        id,
        kind: 'user_message',
        text: lifted.text,
        ...(mergedImages.length > 0 ? { images: mergedImages } : {}),
        ...(steering === undefined ? {} : { steering }),
      },
    ],
  };
};

export const appendRequestErrorItem = (
  transcript: SessionTranscript,
  item: Omit<RequestErrorItem, 'id' | 'kind'>,
): SessionTranscript => ({
  ...transcript,
  items: [...transcript.items, { ...item, id: crypto.randomUUID(), kind: 'request_error' }],
});

/** Empty summaries (nothing answered) leave the transcript unchanged. */
export const appendElicitationSummary = (
  transcript: SessionTranscript,
  summary: ElicitationSummary,
): SessionTranscript =>
  summary.rows.length === 0
    ? transcript
    : {
        ...transcript,
        items: [...transcript.items, { ...summary, id: crypto.randomUUID(), kind: 'elicitation_summary' }],
      };

export const reduceSessionUpdate = (transcript: SessionTranscript, update: unknown): SessionTranscript => {
  if (!isRecord(update) || typeof update.sessionUpdate !== 'string') {
    return transcript;
  }

  switch (update.sessionUpdate) {
    case 'agent_message_chunk': {
      const text = extractTextFromContent(update.content);
      return text === undefined
        ? transcript
        : appendMessageChunk(
            transcript,
            'agent_message',
            typeof update.messageId === 'string' ? update.messageId : undefined,
            text,
          );
    }

    case 'agent_thought_chunk': {
      const text = extractTextFromContent(update.content);
      return text === undefined
        ? transcript
        : appendMessageChunk(
            transcript,
            'agent_thought',
            typeof update.messageId === 'string' ? update.messageId : undefined,
            text,
          );
    }

    case 'available_commands_update':
    case 'config_option_update':
    case 'usage_update':
      return transcript;

    case 'cursor_update': {
      if (
        !isRecord(update.anchor) ||
        typeof update.anchor.type !== 'string' ||
        (update.anchor.position !== 'before' && update.anchor.position !== 'after') ||
        typeof update.cursorId !== 'string'
      ) {
        return transcript;
      }
      const cursors = new Map(transcript.cursors);
      if (update.capabilities == null) cursors.delete(update.cursorId);
      else if (isRecord(update.capabilities)) {
        cursors.set(update.cursorId, {
          anchor: update.anchor as CursorUpdate['anchor'],
          rewindable: update.capabilities.rewind != null,
        });
      }
      return { ...transcript, cursors };
    }

    case 'session_info_update': {
      const failure = sessionFailureOf(update._meta);
      return failure._tag === 'Some' ? upsertSessionFailure(transcript, failure.value) : transcript;
    }

    case 'plan': {
      const entries = parsePlanEntries(update.entries);
      return entries.length === 0
        ? transcript
        : {
            ...transcript,
            items: [...transcript.items, { entries, id: crypto.randomUUID(), kind: 'plan' }],
          };
    }

    case 'tool_call': {
      if (typeof update.toolCallId !== 'string' || typeof update.title !== 'string') {
        return transcript;
      }

      const status = typeof update.status === 'string' ? update.status : 'pending';
      const items = [
        ...transcript.items,
        {
          command: extractRawInputCommand(update.rawInput),
          id: update.toolCallId,
          kind: 'tool_call' as const,
          locationPath: extractLocationPath(update.locations),
          ...withPlanFilePath(extractPlanFilePath(update.rawInput)),
          resultText: extractTextFromContent(update.content),
          status,
          ...withSubagentResults(subagentResultsOf(update.title, update)),
          ...handoffEvidenceOf(update.title, update, status),
          title: update.title,
          toolCallId: update.toolCallId,
          toolKind: isToolKind(update.kind) ? update.kind : undefined,
        },
      ];
      const toolCallIndices = new Map(transcript.toolCallIndices).set(update.toolCallId, items.length - 1);

      return { ...transcript, items, toolCallIndices };
    }

    case 'tool_call_update': {
      if (typeof update.toolCallId !== 'string') {
        return transcript;
      }

      const existingIndex = transcript.toolCallIndices.get(update.toolCallId);
      const command = extractRawInputCommand(update.rawInput);
      const resultText = extractTextFromContent(update.content);
      const status = typeof update.status === 'string' ? update.status : undefined;
      const title = typeof update.title === 'string' ? update.title : undefined;
      const locationPath = extractLocationPath(update.locations);
      const planFilePath = extractPlanFilePath(update.rawInput);
      const toolKind = isToolKind(update.kind) ? update.kind : undefined;

      if (existingIndex !== undefined) {
        const existing = transcript.items[existingIndex];
        if (existing.kind === 'tool_call') {
          const items = [...transcript.items];
          items[existingIndex] = {
            ...existing,
            command: command ?? existing.command,
            locationPath: locationPath ?? existing.locationPath,
            ...withPlanFilePath(planFilePath ?? existing.planFilePath),
            resultText: resultText ?? existing.resultText,
            status: status ?? existing.status,
            ...withSubagentResults(subagentResultsOf(title ?? existing.title, update) ?? existing.subagentResults),
            ...handoffEvidenceOf(title ?? existing.title, update, status ?? existing.status),
            title: title ?? existing.title,
            toolKind: toolKind ?? existing.toolKind,
          };
          return { ...transcript, items };
        }
      }

      const items = [
        ...transcript.items,
        {
          command,
          id: update.toolCallId,
          kind: 'tool_call' as const,
          locationPath,
          ...withPlanFilePath(planFilePath),
          resultText,
          status: status ?? 'unknown',
          ...withSubagentResults(subagentResultsOf(title ?? update.toolCallId, update)),
          ...handoffEvidenceOf(title ?? update.toolCallId, update, status),
          title: title ?? update.toolCallId,
          toolCallId: update.toolCallId,
          toolKind,
        },
      ];
      const toolCallIndices = new Map(transcript.toolCallIndices).set(update.toolCallId, items.length - 1);

      return { ...transcript, items, toolCallIndices };
    }

    case 'user_message_chunk': {
      const rawText = userTextFromContent(update.content);
      const blockImages = extractImageRefsFromContent(update.content);
      const messageId = typeof update.messageId === 'string' ? update.messageId : undefined;
      const existingIndex = messageId === undefined ? undefined : transcript.messageIndices.get(messageId);
      const existing = existingIndex === undefined ? undefined : transcript.items[existingIndex];
      // A replayed Subagent report is verbatim: lifting would strip image links from its body.
      const verbatim =
        rawText !== undefined &&
        (opensSubagentReport(rawText) || (existing?.kind === 'user_message' && opensSubagentReport(existing.text)));
      const lifted =
        rawText === undefined
          ? { images: [] as const, text: undefined }
          : liftUserText(rawText, verbatim, existing?.kind === 'user_message' ? existing.text : '');
      return appendUserMessageChunk(transcript, messageId, lifted.text, [...blockImages, ...lifted.images]);
    }

    case 'session_message':
      return upsertInterSessionMessage(transcript, update, false);

    case 'session_message_chunk':
      return upsertInterSessionMessage(transcript, update, true);

    default:
      return transcript;
  }
};

/**
 * The last non-blank agent message after the last user message: a Spawned subagent session's final message (its task is
 * the last user message; it never receives Steering). Undefined when the turn produced none.
 */
export const lastAgentMessage = (transcript: SessionTranscript): string | undefined => {
  for (let i = transcript.items.length - 1; i >= 0; i -= 1) {
    const item = transcript.items[i];
    if (item.kind === 'user_message') return undefined;
    if (item.kind === 'agent_message' && item.text.trim().length > 0) return item.text;
  }
  return undefined;
};

const MAX_ACTIVITY_LENGTH = 80;

/** Last tool title, else last agent message collapsed to one truncated line. */
export const latestTranscriptActivity = (transcript: SessionTranscript): string | undefined => {
  for (let i = transcript.items.length - 1; i >= 0; i -= 1) {
    const item = transcript.items[i];
    if (item.kind === 'tool_call') return item.title;
    if (item.kind === 'agent_message' && item.text.trim().length > 0) {
      const line = item.text.trim().replace(/\s+/g, ' ');
      return line.length > MAX_ACTIVITY_LENGTH ? `${line.slice(0, MAX_ACTIVITY_LENGTH - 1)}…` : line;
    }
  }
  return undefined;
};
