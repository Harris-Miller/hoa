/**
 * Synthetic Chat items for the Developer panel's Transcript preview. Pure data, never read from a real session: every
 * id, path and message here is invented.
 */
import type { RequestPermissionRequest } from '@lib/effect-acp';
import type { ChatItem, ToolKind } from '@lib/orchestration/harness/sessionUpdateReducer';
import type { SubagentRecord } from '@lib/orchestration/harness/subagent';

export const PREVIEW_SESSION_ID = 'transcript-preview';
const CHILD_RUNNING = 'preview-child-running';
const CHILD_DONE = 'preview-child-done';
const CHILD_FAILED = 'preview-child-failed';
const CHILD_NEEDS_INPUT = 'preview-child-needs-input';
const CHILD_CANCELLED = 'preview-child-cancelled';
const CHILD_UNKNOWN = 'preview-child-unknown';

/** 1×1 PNG, stretched by the image tile. */
const PNG_DOT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const MARKDOWN = [
  '## Markdown sample',
  '',
  'Plain **bold**, _italic_, ~~strike~~ and `inline code`, with a [web link](https://example.com) and a file link [a.ts](/src/a.ts).',
  '',
  '- bullet one',
  '- bullet two',
  '  - nested',
  '',
  '1. first',
  '2. second',
  '',
  '> A block quote.',
  '',
  '```ts',
  'export const add = (a: number, b: number): number => a + b;',
  '```',
  '',
  '| Column | Value |',
  '| --- | --- |',
  '| alpha | 1 |',
  '| beta | 2 |',
  '',
  `A very long unbroken token: ${'x'.repeat(220)}`,
].join('\n');

const toolCalls: ChatItem[] = [
  {
    id: 'tool-read',
    kind: 'tool_call',
    locationPath: '/src/a.ts',
    resultText: 'export const a = 1;',
    status: 'completed',
    title: 'Read /src/a.ts',
    toolCallId: 'tc-read',
    toolKind: 'read',
  },
  {
    command: 'pnpm test',
    id: 'tool-exec-running',
    kind: 'tool_call',
    status: 'in_progress',
    title: 'Run tests',
    toolCallId: 'tc-exec-running',
    toolKind: 'execute',
  },
  {
    command: 'pnpm build',
    id: 'tool-exec-failed',
    kind: 'tool_call',
    resultText: 'error TS2322: Type string is not assignable to type number.',
    status: 'failed',
    title: 'Build',
    toolCallId: 'tc-exec-failed',
    toolKind: 'execute',
  },
  {
    id: 'tool-edit',
    kind: 'tool_call',
    locationPath: '/src/b.ts',
    status: 'completed',
    title: 'Edit /src/b.ts',
    toolCallId: 'tc-edit',
    toolKind: 'edit',
  },
  {
    id: 'tool-search',
    kind: 'tool_call',
    resultText: Array.from({ length: 60 }, (_, i) => `src/file${i}.ts:${i + 1}: match`).join('\n'),
    status: 'completed',
    title: 'Search "match"',
    toolCallId: 'tc-search',
    toolKind: 'search',
  },
  {
    id: 'tool-fetch',
    kind: 'tool_call',
    status: 'pending',
    title: 'Fetch https://example.com',
    toolCallId: 'tc-fetch',
    toolKind: 'fetch',
  },
  {
    id: 'tool-delete',
    kind: 'tool_call',
    locationPath: '/src/old.ts',
    status: 'completed',
    title: 'Delete /src/old.ts',
    toolCallId: 'tc-delete',
    toolKind: 'delete',
  },
  {
    id: 'tool-move',
    kind: 'tool_call',
    locationPath: '/src/a.ts',
    status: 'completed',
    title: 'Move /src/a.ts to /src/c.ts',
    toolCallId: 'tc-move',
    toolKind: 'move',
  },
  {
    id: 'tool-think',
    kind: 'tool_call',
    status: 'completed',
    title: 'Think about the design',
    toolCallId: 'tc-think',
    toolKind: 'think',
  },
  {
    id: 'tool-other',
    kind: 'tool_call',
    status: 'completed',
    title: 'Custom tool',
    toolCallId: 'tc-other',
    toolKind: 'other',
  },
  {
    command: 'pnpm lint',
    id: 'tool-exec-cancelled',
    kind: 'tool_call',
    status: 'cancelled',
    title: 'Lint (cancelled)',
    toolCallId: 'tc-exec-cancelled',
    toolKind: 'execute',
  },
  {
    id: 'tool-unknown',
    kind: 'tool_call',
    status: 'unknown',
    title: 'Tool with an unreported status',
    toolCallId: 'tc-unknown',
  },
  {
    id: 'tool-plan-file',
    kind: 'tool_call',
    planFilePath: '/plans/preview.md',
    status: 'completed',
    title: 'ExitPlanMode',
    toolCallId: 'tc-plan-file',
    toolKind: 'switch_mode',
  },
];

const toolExamples: Record<ToolKind, { title: string; command?: string; locationPath?: string; resultText: string }> = {
  execute: { title: 'Terminal: run tests', command: 'pnpm test', resultText: 'Tests passed.' },
  read: { title: 'Read /src/example.ts', locationPath: '/src/example.ts', resultText: 'export const example = 1;' },
  edit: {
    title: 'Edit /src/example.ts',
    locationPath: '/src/example.ts',
    resultText: '- const value = 1;\n+ const value = 2;',
  },
  delete: { title: 'Delete /src/old.ts', locationPath: '/src/old.ts', resultText: 'File deleted.' },
  move: { title: 'Move /src/old.ts to /src/new.ts', locationPath: '/src/old.ts', resultText: 'File moved.' },
  search: { title: 'Web search https://example.com/search', resultText: 'Found a matching page.' },
  fetch: { title: 'Fetch https://example.com', resultText: 'Page content.' },
  think: { title: 'Think about the implementation', resultText: 'Consider the available approaches.' },
  switch_mode: { title: 'Switch to plan mode', resultText: 'Plan mode enabled.' },
  other: { title: 'Run custom tool', resultText: 'Custom tool output.' },
};

const toolStateExamples = (): ChatItem[] =>
  (Object.entries(toolExamples) as [ToolKind, (typeof toolExamples)[ToolKind]][]).flatMap(([toolKind, example]) =>
    ['pending', 'in_progress', 'completed', 'failed'].map(status => ({
      ...example,
      id: `matrix-${toolKind}-${status}`,
      kind: 'tool_call' as const,
      resultText:
        status === 'completed' ? example.resultText : status === 'failed' ? 'The tool call failed.' : undefined,
      status,
      title: `${example.title} (${status})`,
      toolCallId: `matrix-${toolKind}-${status}`,
      toolKind,
    })),
  );

const handoffTurn: ChatItem[] = [
  { id: 'handoff-user', kind: 'user_message', text: 'Hand this over to another agent.' },
  {
    handoffAccepted: true,
    handoffDocument: '# Handoff\n\nContinue the preview work.',
    id: 'handoff-tool',
    kind: 'tool_call',
    status: 'completed',
    title: 'mcp__hoa_hub__submit_handoff',
    toolCallId: 'tc-handoff',
  },
];

/** One of every Chat item kind and their relevant states, in a plausible order. */
export const showcaseItems = (): readonly ChatItem[] => [
  { id: 'u1', kind: 'user_message', text: 'Explain the **transcript**, then run the tests.' },
  {
    endedAt: 1_700_000_042_000,
    id: 'u2',
    images: [
      { mimeType: 'image/png', name: 'screenshot.png', previewDataUrl: PNG_DOT },
      { mimeType: 'image/png', name: 'no-preview.png', uri: 'file:///missing.png' },
    ],
    kind: 'user_message',
    startedAt: 1_700_000_000_000,
    text: 'Here are two images.',
  },
  { id: 'u3', kind: 'user_message', steering: true, text: 'Steering: also check the lint.' },
  { id: 'th1', kind: 'agent_thought', text: 'Thinking about how the transcript is grouped into Work regions…' },
  ...toolCalls,
  {
    id: 'tool-matrix-prompt',
    kind: 'user_message',
    text: 'Show each tool type in pending, running, completed and failed states.',
  },
  ...toolStateExamples(),
  {
    entries: [
      { content: 'Done step', priority: 'high', status: 'completed' },
      { content: 'Current step', priority: 'medium', status: 'in_progress' },
      { content: 'Next step', priority: 'low', status: 'pending' },
    ],
    id: 'plan1',
    kind: 'plan',
  },
  {
    entries: [
      { content: 'Failed step', priority: 'high', status: 'failed' },
      { content: 'Cancelled step', priority: 'medium', status: 'cancelled' },
      { content: 'Step without a status', priority: 'low' },
    ],
    id: 'plan2',
    kind: 'plan',
  },
  { id: 'sub1', kind: 'subagent', subagentSessionId: CHILD_RUNNING },
  { id: 'sub2', kind: 'subagent', subagentSessionId: CHILD_DONE },
  { id: 'sub3', kind: 'subagent', subagentSessionId: CHILD_FAILED },
  { id: 'sub4', kind: 'subagent', subagentSessionId: CHILD_NEEDS_INPUT },
  { id: 'sub5', kind: 'subagent', subagentSessionId: CHILD_CANCELLED },
  { id: 'sub6', kind: 'subagent', subagentSessionId: CHILD_UNKNOWN },
  {
    id: 'ism1',
    kind: 'inter_session_message',
    messageId: 'm1',
    recipientSessionId: CHILD_RUNNING,
    senderSessionId: PREVIEW_SESSION_ID,
    text: 'Please report back when finished.',
  },
  {
    caption: undefined,
    id: 'elic1',
    kind: 'elicitation_summary',
    message: 'Which approach?',
    rows: [
      { caption: 'Question 1', label: 'Approach', note: 'Because it is simplest', value: 'Atoms' },
      { caption: undefined, label: 'Scope', note: undefined, value: 'Everything' },
    ],
  } as ChatItem,
  {
    code: -32603,
    details: 'Prompt is 120000 characters; the limit is 100000',
    id: 'err1',
    kind: 'request_error',
    message: 'Exceeds max character length',
    method: 'session/prompt',
  },
  {
    actions: ['retry'],
    category: 'connection',
    details: 'ECONNRESET while streaming',
    id: 'fail-warning',
    kind: 'session_failure',
    reason: 'network',
    revision: 1,
    severity: 'warning',
    title: 'Connection interrupted',
  },
  {
    actions: ['retry', 'login', 'new_session'],
    category: 'access',
    id: 'fail-error',
    kind: 'session_failure',
    revision: 1,
    severity: 'error',
    title: 'Signed out',
  },
  ...handoffTurn,
  { id: 'a-last', kind: 'agent_message', text: 'All done.' },
];

const subagent = (
  sessionId: string,
  state: string,
  task: string,
  transcriptItems: readonly ChatItem[] = [],
): SubagentRecord[string] => ({
  kind: 'native',
  name: sessionId,
  parentSessionId: PREVIEW_SESSION_ID,
  sessionId,
  state: { state },
  task,
  transcript: {
    items: transcriptItems,
    cursors: new Map(),
    messageIndices: new Map(),
    toolCallIndices: new Map(),
  },
});

export const showcaseSubagents = (): SubagentRecord => ({
  [CHILD_RUNNING]: subagent(CHILD_RUNNING, 'running', 'Investigate the flaky test', [
    { id: 'c1', kind: 'agent_message', text: 'Looking at the test…' },
  ]),
  [CHILD_DONE]: subagent(CHILD_DONE, 'completed', 'Summarise the diff', [
    { id: 'c2', kind: 'agent_message', text: 'Summary written.' },
  ]),
  [CHILD_FAILED]: {
    ...subagent(CHILD_FAILED, 'failed', 'Run the migration'),
    state: { error: 'boom', state: 'failed' },
  },
  [CHILD_NEEDS_INPUT]: subagent(CHILD_NEEDS_INPUT, 'requires_action', 'Wait for a decision'),
  [CHILD_CANCELLED]: subagent(CHILD_CANCELLED, 'cancelled', 'Refactor the module'),
  [CHILD_UNKNOWN]: subagent(CHILD_UNKNOWN, 'some_future_state', 'Report on a state the host does not know'),
});

/** One agent answer exercising the Markdown the chat renders: headings, emphasis, links, a table and a long token. */
export const markdownItems = (): readonly ChatItem[] => [
  { id: 'md-u', kind: 'user_message', text: 'Show me the Markdown the chat can render.' },
  { id: 'md-a', kind: 'agent_message', text: MARKDOWN },
];

/** A short turn still in flight, its last item a thought: the Work region's clock counts up from `startedAt`. */
export const inFlightItems = (startedAt: number): readonly ChatItem[] => [
  { id: 'if-u', kind: 'user_message', startedAt, text: 'Why is the build flaky?' },
  {
    id: 'if-read',
    kind: 'tool_call',
    locationPath: '/src/build.ts',
    resultText: 'export const build = () => {};',
    status: 'completed',
    title: 'Read /src/build.ts',
    toolCallId: 'tc-if-read',
    toolKind: 'read',
  },
  {
    id: 'if-thought',
    kind: 'agent_thought',
    text: 'The build reads a file another step writes. Checking whether that order is guaranteed…',
  },
];

export const PREVIEW_PERMISSION_REQUEST: RequestPermissionRequest = {
  options: [
    { kind: 'allow_once', name: 'Allow once', optionId: 'allow-once' },
    { kind: 'allow_always', name: 'Allow always', optionId: 'allow-always' },
    { kind: 'reject_once', name: 'Reject', optionId: 'reject' },
  ],
  sessionId: PREVIEW_SESSION_ID,
  toolCall: { title: 'Run `rm -rf build`', toolCallId: 'tc-permission' },
};
