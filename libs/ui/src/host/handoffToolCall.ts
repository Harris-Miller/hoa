/**
 * Recognising the Hub's `submit_handoff` tool call in a Session transcript (glossary: Handoff). Never by prompt text:
 * only a call to that tool whose result says the Harness accepted the document counts.
 */
import { MCP_SERVER_NAME, SubmitHandoffArgs } from '@lib/hub/protocol';
import { Option, Predicate, Schema } from 'effect';

import { renderHandoffDocument } from './handoffDocument.ts';

/** The tool's success text, also what an accepted call's result carries in a live and a replayed transcript. */
export const HANDOFF_RECEIVED_TEXT = 'Handoff document received.';

/**
 * Whether a tool call's title names the Hub's `submit_handoff`: live Codex `Tool: hoa-hub/submit_handoff`, a replayed
 * bare function name (`mcp__hoa_hub__submit_handoff`), Claude's `mcp__hoa-hub__submit_handoff`.
 */
const HUB_SUBMIT_HANDOFF = new RegExp(
  `${MCP_SERVER_NAME.replaceAll(/[^a-z0-9]+/gi, '[^a-z0-9]+')}[^a-z0-9]+submit_handoff$`,
  'i',
);

export const isHubSubmitHandoffTitle = (title: string): boolean => HUB_SUBMIT_HANDOFF.test(title);

/**
 * The rendered document of a `submit_handoff` call's `rawInput`, when it is a valid call: the structured fields, or the
 * earlier single `document` string (kept so transcripts saved before the structured schema still show their marker).
 */
export const handoffDocumentOf = (rawInput: unknown): string | undefined => {
  const structured = Option.getOrUndefined(
    Option.map(Schema.decodeUnknownOption(SubmitHandoffArgs)(rawInput), renderHandoffDocument),
  );
  if (structured !== undefined) {
    return structured;
  }
  return Predicate.isObject(rawInput) && typeof rawInput.document === 'string' && rawInput.document.trim().length > 0
    ? rawInput.document
    : undefined;
};

/** Whether a result text (and status) says the Harness accepted the document; a rejected or malformed call never does. */
export const isHandoffAccepted = (resultText: string | undefined, status: string | undefined): boolean =>
  status !== 'failed' && resultText?.includes(HANDOFF_RECEIVED_TEXT) === true;
