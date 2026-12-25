/**
 * Scripts for the Streaming Transcript Preview (story-only, never imported by the app): deterministic groups of agent
 * updates that the preview feeds through the Harness event fold, the path a live connection uses.
 */
import type { ChatItem } from '@lib/orchestration/harness/sessionUpdateReducer';

/** One thing the Agent or the Harness does inside a step. */
export type StreamEvent =
  | { readonly kind: 'answer' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'chunk'; readonly text: string; readonly thought?: true }
  | { readonly kind: 'end' }
  | { readonly kind: 'permission' }
  | {
      readonly kind: 'tool';
      readonly status: 'completed' | 'pending';
      readonly title: string;
      readonly toolCallId: string;
    };

/** The events applied together by one Next. */
export type StreamGroup = { readonly events: readonly StreamEvent[]; readonly label: string };

export type StreamScript = {
  readonly groups: readonly StreamGroup[];
  /** Chat items already in the transcript when the turn starts. */
  readonly history: () => readonly ChatItem[];
  readonly id: 'cancelled' | 'long-history' | 'permission' | 'turn';
};

const chunks = (...texts: readonly string[]): readonly StreamEvent[] =>
  texts.map((text): StreamEvent => ({ kind: 'chunk', text }));

const promptHistory = (): readonly ChatItem[] => [
  { id: 'u-stream', kind: 'user_message', text: 'Explain the build pipeline' },
];

/** The turn up to its tool call and the text after it: incomplete Markdown at every step. */
const OPENING: readonly StreamGroup[] = [
  {
    events: [
      { kind: 'chunk', text: 'Let me ', thought: true },
      { kind: 'chunk', text: 'check the config.', thought: true },
    ],
    label: 'A thought streams',
  },
  { events: chunks('## Build', ' pipeline\n\nIt has **thr', 'ee stages'), label: 'A heading and an unfinished bold' },
  {
    events: chunks('**.\n\n- lint\n- test\n- bundle\n\n```', 'sh\nturbo run ', 'build'),
    label: 'A list and an open code fence',
  },
  { events: chunks('\n```\n\nThat is the first part.'), label: 'The fence closes' },
  {
    events: [{ kind: 'tool', status: 'pending', title: 'Run pnpm build', toolCallId: 'build' }],
    label: 'A tool call starts after the text',
  },
  {
    events: [
      { kind: 'tool', status: 'completed', title: 'Run pnpm build', toolCallId: 'build' },
      ...chunks('The build ', 'passed.'),
    ],
    label: 'The tool call finishes, more text follows',
  },
];

const SCRIPTS: readonly StreamScript[] = [
  {
    groups: [...OPENING, { events: [{ kind: 'end' }], label: 'The turn completes' }],
    history: promptHistory,
    id: 'turn',
  },
  {
    groups: [
      ...OPENING.slice(0, 3),
      { events: [{ kind: 'cancel' }], label: 'The user cancels mid-stream: streamed text is kept' },
    ],
    history: promptHistory,
    id: 'cancelled',
  },
  {
    groups: [
      ...OPENING,
      { events: [{ kind: 'permission' }], label: 'A permission request arrives after the text' },
      { events: [{ kind: 'answer' }], label: 'The user allows it: the request clears' },
      { events: [{ kind: 'end' }], label: 'The turn completes' },
    ],
    history: promptHistory,
    id: 'permission',
  },
  {
    groups: [
      ...Array.from({ length: 40 }, (_, index): StreamGroup => ({
        events: chunks(
          `## Section ${String(index)}\n\nParagraph ${String(index)} with **bold**, \`code\` and a `,
          `[link](https://example.com/${String(index)}) in running text that wraps a few lines.\n\n`,
          '- first item\n- second item\n\n',
        ),
        label: `Section ${String(index)} streams`,
      })),
      { events: [{ kind: 'end' }], label: 'The turn completes' },
    ],
    // 100 tool call / message pairs, like the mock agent's `history` param, then the prompt.
    history: () => [
      ...Array.from({ length: 100 }, (_, index): ChatItem[] => [
        {
          id: `h-tool-${String(index)}`,
          kind: 'tool_call',
          status: 'completed',
          title: `Read file ${String(index)}`,
          toolCallId: `h-tool-${String(index)}`,
        },
        { id: `h-msg-${String(index)}`, kind: 'agent_message', text: `History message ${String(index)}.` },
      ]).flat(),
      ...promptHistory(),
    ],
    id: 'long-history',
  },
];

export const streamScript = (id: StreamScript['id']): StreamScript => {
  const found = SCRIPTS.find(candidate => candidate.id === id);
  if (found === undefined) {
    throw new Error(`Unknown streaming script ${id}`);
  }
  return found;
};

/** One line for the event list. Chunk text is shown as it is: it is synthetic. */
export const describeEvent = (event: StreamEvent): string => {
  switch (event.kind) {
    case 'answer':
      return 'permission request answered (Allow once)';
    case 'cancel':
      return 'Prompt turn cancel';
    case 'chunk':
      return `${event.thought === true ? 'thought' : 'message'} chunk ${JSON.stringify(event.text)}`;
    case 'end':
      return 'Prompt turn ends';
    case 'permission':
      return 'permission request';
    case 'tool':
      return `tool call "${event.title}" (${event.status})`;
  }
};
