import { Schema } from 'effect';

import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { agentLaunchTargetLabel } from './agentLaunchTarget.ts';

/**
 * System prompt snapshot (glossary): the exact text appended to a Provider's system prompt and the display name it was
 * chosen under, stamped on a session when it is created and re-sent unchanged on every load and resume. Private data:
 * never logged, never in analytics, masked in the RPC wire log.
 */
export const SessionSystemPromptSchema = Schema.Struct({ name: Schema.NonEmptyString, text: Schema.NonEmptyString });
export type SessionSystemPrompt = typeof SessionSystemPromptSchema.Type;

/** Why a session RPC refused to carry a system prompt. Never carries the prompt's name or text. */
export class SystemPromptRefused extends Schema.TaggedError<SystemPromptRefused>()('SystemPromptRefused', {
  launchTarget: Schema.String,
  message: Schema.String,
  reason: Schema.Literals(['blank', 'unsupported']),
}) {}

/** The refusal for `systemPrompt` on `launchTarget`, or undefined when it may be sent. The text is checked as given, never trimmed. */
export const systemPromptRefusal = (
  launchTarget: AgentLaunchTarget,
  supported: boolean,
  systemPrompt: SessionSystemPrompt,
): SystemPromptRefused | undefined => {
  if (systemPrompt.text.trim() === '' || systemPrompt.name.trim() === '') {
    return new SystemPromptRefused({
      launchTarget,
      message: 'A system prompt needs a name and text with at least one non-whitespace character.',
      reason: 'blank',
    });
  }
  return supported
    ? undefined
    : new SystemPromptRefused({
        launchTarget,
        message: `${agentLaunchTargetLabel(launchTarget)} does not support system prompts. Choose a supported Provider or use the Provider default.`,
        reason: 'unsupported',
      });
};

/** The standard ACP `systemPrompt` request field: append mode, one text block with the exact text. */
export const systemPromptWire = ({ text }: SessionSystemPrompt) => ({
  systemPrompt: { content: [{ text, type: 'text' as const }], mode: 'append' },
});

/** `systemPrompt` with no key for an absent value (normalizes `undefined` out of carried records). */
export const normalizeSystemPrompt = (
  systemPrompt: SessionSystemPrompt | undefined,
): { readonly systemPrompt?: SessionSystemPrompt } =>
  systemPrompt === undefined ? {} : { systemPrompt: { name: systemPrompt.name, text: systemPrompt.text } };
