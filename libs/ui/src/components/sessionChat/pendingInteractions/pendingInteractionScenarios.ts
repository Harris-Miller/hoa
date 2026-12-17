import {
  CreateElicitationFormRequest,
  CreateElicitationUrlSessionRequest,
  RequestPermissionRequest,
} from '@lib/effect-acp';
import { Schema } from 'effect';

/** Request builders and named scenarios for every Pending interaction variation; shared by the dev panel, stories and tests. */

export const formRequest = (message: string, properties: Record<string, unknown>, required: string[] = []) =>
  Schema.decodeUnknownSync(CreateElicitationFormRequest)({
    message,
    mode: 'form',
    requestedSchema: { properties, required, type: 'object' },
    sessionId: 'playground',
  });

export const urlRequest = (url: string, message = 'Sign in to continue') =>
  Schema.decodeUnknownSync(CreateElicitationUrlSessionRequest)({
    elicitationId: 'playground-url',
    message,
    mode: 'url',
    sessionId: 'playground',
    url,
  });

type PermissionOptionKind = 'allow_always' | 'allow_once' | 'reject_always' | 'reject_once';

export const permissionRequest = (
  title: string | undefined,
  options: readonly { readonly kind: PermissionOptionKind; readonly name: string }[],
) =>
  Schema.decodeUnknownSync(RequestPermissionRequest)({
    options: options.map((option, index) => ({ ...option, optionId: `option-${index}` })),
    sessionId: 'playground',
    toolCall: title === undefined ? { toolCallId: 'call-1' } : { title, toolCallId: 'call-1' },
  });

export const choices = [
  { const: 'atoms', title: 'Atoms' },
  { const: 'reducer', title: 'Reducer' },
  { const: 'context', title: 'Context' },
];

/** Claude pairs a choice question with a free-text "Other" field via `_askUserQuestionCustomAnswer`. */
export const claudeOther = (questionId: string) => ({
  _meta: { _askUserQuestionCustomAnswer: { questionId } },
  title: 'Other',
  type: 'string',
});

/** Codex pairs a choice question with an optional note via `codex.role: user_note`. */
export const codexNote = (questionId: string) => ({
  _meta: { codex: { questionId, role: 'user_note' } },
  title: 'Add a note',
  type: 'string',
});

export const singleChoice = (description: string, title: string) => ({
  description,
  oneOf: choices,
  title,
  type: 'string',
});

export const multiChoice = (description: string, title: string, extra: Record<string, unknown> = {}) => ({
  description,
  items: { anyOf: choices },
  title,
  type: 'array',
  ...extra,
});

export type ElicitationScenario = {
  readonly request: ReturnType<typeof formRequest> | CreateElicitationUrlSessionRequest;
  readonly title: string;
};

export type PermissionScenario = {
  readonly request: RequestPermissionRequest;
  readonly title: string;
};

const standardOptions = [
  { kind: 'allow_once', name: 'Allow once' },
  { kind: 'allow_always', name: 'Always allow' },
  { kind: 'reject_once', name: 'Reject' },
  { kind: 'reject_always', name: 'Always reject' },
] as const;

export const PERMISSION_SCENARIOS: readonly PermissionScenario[] = [
  { request: permissionRequest('Run `pnpm test`', standardOptions), title: 'Four standard options' },
  {
    request: permissionRequest('Edit src/index.ts', [
      { kind: 'allow_once', name: 'Allow' },
      { kind: 'reject_once', name: 'Deny' },
    ]),
    title: 'Two options',
  },
  {
    request: permissionRequest(
      'Run a command',
      Array.from({ length: 9 }, (_, index) => ({
        kind:
          index % 3 === 0
            ? ('allow_once' as const)
            : index % 3 === 1
              ? ('allow_always' as const)
              : ('reject_once' as const),
        name: `Option number ${index + 1}`,
      })),
    ),
    title: 'Many options (wrap)',
  },
  {
    request: permissionRequest(
      'Run `find /Users/example/projects -name "*.generated.ts" -not -path "*/node_modules/*" -exec grep -l "TODO" {} +` and write the matches to a report file in the output directory',
      standardOptions,
    ),
    title: 'Long tool title',
  },
  { request: permissionRequest(undefined, standardOptions), title: 'No title (fallback)' },
  {
    request: permissionRequest('Subagent: read docs/plans/overview.md', standardOptions.slice(0, 3)),
    title: 'Subagent-style title',
  },
];

const SINGLE_QUESTION: readonly ElicitationScenario[] = [
  {
    request: formRequest(
      'One question',
      { q0: { description: 'What should we call it?', title: 'Name', type: 'string' } },
      ['q0'],
    ),
    title: 'Text',
  },
  {
    request: formRequest('One question', {
      q0: {
        _meta: { codex: { isSecret: true } },
        description: 'Paste the API token',
        title: 'Token',
        type: 'string',
      },
    }),
    title: 'Text (secret)',
  },
  {
    request: formRequest('One question', {
      q0: { description: 'Where do we send the report?', format: 'email', title: 'Email', type: 'string' },
    }),
    title: 'Text (email format)',
  },
  {
    request: formRequest('One question', {
      q0: { description: 'How many retries?', maximum: 5, minimum: 1, title: 'Retries', type: 'integer' },
    }),
    title: 'Integer',
  },
  {
    request: formRequest('One question', {
      q0: { description: 'Sampling temperature?', maximum: 1, minimum: 0, title: 'Temperature', type: 'number' },
    }),
    title: 'Number',
  },
  {
    request: formRequest('One question', { q0: { description: 'Run the tests?', title: 'Tests', type: 'boolean' } }),
    title: 'Boolean',
  },
  {
    request: formRequest('One question', { q0: singleChoice('Which approach?', 'State') }, ['q0']),
    title: 'Single choice',
  },
  {
    request: formRequest('One question', {
      q0: singleChoice('Which approach?', 'State'),
      q0_custom: claudeOther('q0'),
    }),
    title: 'Single choice + Other (Claude)',
  },
  {
    request: formRequest('One question', {
      q0: singleChoice('Which approach?', 'State'),
      q0_note: codexNote('q0'),
    }),
    title: 'Single choice + note (Codex)',
  },
  {
    request: formRequest('One question', { q0: multiChoice('Which features?', 'Features') }),
    title: 'Multi choice',
  },
  {
    request: formRequest(
      'One question',
      {
        q0: multiChoice('Pick two or three', 'Features', { maxItems: 3, minItems: 2 }),
        q0_custom: claudeOther('q0'),
      },
      ['q0'],
    ),
    title: 'Multi choice + Other, min/max (Claude)',
  },
  {
    request: formRequest('One question', {
      q0: multiChoice('Which features?', 'Features'),
      q0_note: codexNote('q0'),
    }),
    title: 'Multi choice + note (Codex)',
  },
  {
    request: formRequest(
      'One question',
      { q0: multiChoice('Pick exactly two', 'Features', { maxItems: 2, minItems: 2 }) },
      ['q0'],
    ),
    title: 'Multi choice, min/max violation (pick one or all three)',
  },
  {
    request: formRequest('One question', {
      q0: { description: 'Choose a size', title: 'Size', type: 'object' },
    }),
    title: 'Unsupported field type',
  },
  {
    request: formRequest('One question', {
      q0: {
        description:
          'Which of these deliberately very long option labels should the agent use when it generates the migration plan for the monorepo?',
        oneOf: [
          {
            const: 'a',
            title:
              'Migrate every package at once in a single enormous change that touches all workspaces and lockfiles together',
          },
          { const: 'b', title: 'Migrate package by package, keeping each intermediate state building and green' },
        ],
        title: 'Migration strategy for the whole repository including shared tooling',
        type: 'string',
      },
    }),
    title: 'Very long labels',
  },
];

const MULTI_QUESTION: readonly ElicitationScenario[] = [
  {
    request: formRequest(
      'Mixed question types',
      {
        q0: singleChoice('Approach?', 'State'),
        q0_custom: claudeOther('q0'),
        q1: multiChoice('Features?', 'Features'),
        q2: { description: 'Tests?', title: 'Tests', type: 'boolean' },
        q3: { description: 'Retries?', maximum: 5, minimum: 1, title: 'Retries', type: 'integer' },
        q4: { description: 'Name?', title: 'Name', type: 'string' },
      },
      ['q0', 'q3'],
    ),
    title: 'Mixed (5 questions, some required)',
  },
  {
    request: formRequest(
      'Claude AskUserQuestion',
      {
        question_0: singleChoice('Which library?', 'Library'),
        question_0_custom: claudeOther('question_0'),
        question_1: multiChoice('Which extras?', 'Extras'),
        question_1_custom: claudeOther('question_1'),
      },
      ['question_0'],
    ),
    title: 'Claude-style (choice + Other)',
  },
  {
    request: formRequest('Codex request_user_input', {
      question_0: singleChoice('Which approach?', 'Approach'),
      question_0_note: codexNote('question_0'),
      question_1: {
        _meta: { codex: { isSecret: true } },
        description: 'Token?',
        title: 'Token',
        type: 'string',
      },
    }),
    title: 'Codex-style (choice + note, secret)',
  },
  {
    request: formRequest('Two questions', {
      q0: singleChoice('Approach?', 'State'),
      q1: { description: 'Tests?', title: 'Tests', type: 'boolean' },
    }),
    title: 'Two questions',
  },
  {
    request: formRequest(
      'Six questions',
      Object.fromEntries(
        Array.from({ length: 6 }, (_, index) => [`q${index}`, singleChoice(`Question ${index + 1}?`, `Q${index + 1}`)]),
      ),
      ['q0', 'q5'],
    ),
    title: 'Six questions',
  },
];

const URL_MODE: readonly ElicitationScenario[] = [
  { request: urlRequest('https://auth.example.com/login?token=abc'), title: 'URL' },
  { request: urlRequest('file:///etc/passwd', 'Open this file'), title: 'URL, not http (Open link disabled)' },
  {
    request: urlRequest(
      `https://auth.example.com/oauth/authorize?client_id=${'a'.repeat(40)}&redirect_uri=${encodeURIComponent('https://app.example.com/callback')}&scope=${'read%20write%20'.repeat(8)}&state=${'x'.repeat(64)}`,
    ),
    title: 'Long URL',
  },
];

export const ELICITATION_SECTIONS: readonly {
  readonly scenarios: readonly ElicitationScenario[];
  readonly title: string;
}[] = [
  { scenarios: SINGLE_QUESTION, title: 'Single question' },
  { scenarios: MULTI_QUESTION, title: 'Multiple questions' },
  { scenarios: URL_MODE, title: 'URL mode' },
];

/** Looks a scenario up by title so stories and tests stay readable; throws when the title is mistyped. */
export const elicitationScenario = (title: string): ElicitationScenario => {
  const found = ELICITATION_SECTIONS.flatMap(section => section.scenarios).find(scenario => scenario.title === title);
  if (found === undefined) throw new Error(`Unknown elicitation scenario: ${title}`);
  return found;
};
