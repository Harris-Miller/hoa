/** Handoff prompt text. The document itself arrives through the hub's `submit_handoff` tool, never by parsing replies. */

/** Editable guidance on what the document should contain. Never names an agent-specific tool. */
export const HANDOFF_CONTENT_GUIDANCE = `Write a handoff document summarizing the current conversation so a fresh agent can continue the work.

If any skills apply to the remaining work, include a "suggested skills" section naming each skill the next agent should use and why. Omit the section when no skill applies.

Do not duplicate content already captured in other artifacts (specs, plans, ADRs, issues, commits, diffs). Reference them by path or URL instead.`;

/** Fixed instructions appended to every source prompt: how the document is delivered, and redaction. */
export const HANDOFF_FIXED_SUFFIX = `Redact any sensitive information, such as API keys, passwords, or personally identifiable information.

Deliver the document by calling the \`submit_handoff\` tool exactly once, passing the whole document as its \`document\` argument. Do not write the document in your reply.`;

export const buildSourceHandoffPrompt = (guidance: string = HANDOFF_CONTENT_GUIDANCE): string =>
  `${guidance.trim()}\n\n${HANDOFF_FIXED_SUFFIX}`;

export const SOURCE_HANDOFF_PROMPT = buildSourceHandoffPrompt();

/** The target session's first prompt: the submitted document, framed for the fresh agent. */
export const buildTargetHandoffSeedPrompt = (handoffDocument: string): string =>
  `Here is a handoff document from a previous agent chat:

<handoff>
${handoffDocument}
</handoff>

Review it and then ask the user what they would like to do next.`;
