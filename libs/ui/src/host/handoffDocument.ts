import { HANDOFF_FIELD_NAMES } from '@lib/hub/protocol';
import type { SubmitHandoffArgs } from '@lib/hub/protocol';

/** Handoff prompt text. The document itself arrives through the hub's `submit_handoff` tool, never by parsing replies. */

/** Editable guidance on what the document should contain. Never names an agent-specific tool. */
export const HANDOFF_CONTENT_GUIDANCE = `Write a handoff document summarizing the current conversation so a fresh agent can continue the work.

If any skills apply to the remaining work, include a "suggested skills" section naming each skill the next agent should use and why. Omit the section when no skill applies.

Do not duplicate content already captured in other artifacts (specs, plans, ADRs, issues, commits, diffs). Reference them by path or URL instead.`;

/** Fixed instructions appended to every source prompt: how the document is delivered, and redaction. */
export const HANDOFF_FIXED_SUFFIX = `Redact any sensitive information, such as API keys, passwords, or personally identifiable information.

Deliver the document by calling the \`submit_handoff\` tool, with these fields (Markdown text; do not write the document in your reply):
- \`goal\` (required): what the work is trying to achieve.
- \`currentState\` (required): where the work stands now.
- \`nextSteps\` (required): what the next agent should do first.
- \`decisions\`: decisions already made, and why.
- \`openQuestions\`: unresolved questions or risks.
- \`artifacts\`: paths or URLs of specs, plans, issues, PRs and files to read, one per line.
- \`notes\`: anything else.

If the tool returns an error, fix the call as it says and call again. Submit the document once it is accepted.`;

export const buildSourceHandoffPrompt = (guidance: string = HANDOFF_CONTENT_GUIDANCE): string =>
  `${guidance.trim()}\n\n${HANDOFF_FIXED_SUFFIX}`;

export const SOURCE_HANDOFF_PROMPT = buildSourceHandoffPrompt();

/** Continue's default Seed text: the closing instruction of the target's first prompt. */
export const DEFAULT_SEED_TEXT = 'Review it and then ask the user what they would like to do next.';

/** The target session's first prompt: the submitted document, framed for the fresh agent, closed by the Seed text. */
export const buildTargetHandoffSeedPrompt = (handoffDocument: string, seedText: string = DEFAULT_SEED_TEXT): string =>
  `Here is a handoff document from a previous agent chat:

<handoff>
${handoffDocument}
</handoff>

${seedText.trim()}`;

/** Implement plan's first prompt: always begins `Implement <plan file>`, closed by the Seed text; no handoff document. */
export const buildPlanSeedPrompt = (planFile: string, seedText: string): string => {
  const head = `Implement ${planFile.trim()}`;
  return seedText.trim() === '' ? head : `${head}\n\n${seedText.trim()}`;
};

const FIELD_HEADINGS: Record<(typeof HANDOFF_FIELD_NAMES)[number], string> = {
  artifacts: 'Referenced artifacts',
  currentState: 'Current state',
  decisions: 'Decisions',
  goal: 'Goal',
  nextSteps: 'Next steps',
  notes: 'Notes',
  openQuestions: 'Open questions',
};

/** The submitted fields as one Markdown document: a section per non-blank field, in a fixed order. */
export const renderHandoffDocument = (args: typeof SubmitHandoffArgs.Type): string =>
  HANDOFF_FIELD_NAMES.flatMap(name => {
    const text = args[name]?.trim() ?? '';
    return text === '' ? [] : [`## ${FIELD_HEADINGS[name]}\n\n${text}`];
  }).join('\n\n');
