/** Credential redaction for the developer panel's RPC wire log: MCP server `headers` / `env` values (ACP: "credentials"), and system prompt text. */
import { Predicate } from 'effect';

export const REDACTED = '[redacted]';

const redactNameValues = (entries: unknown): unknown =>
  Array.isArray(entries)
    ? entries.map((entry: unknown) => (Predicate.isObject(entry) ? { ...entry, value: REDACTED } : entry))
    : entries;

const redactServer = (server: unknown): unknown =>
  Predicate.isObject(server)
    ? {
        ...server,
        ...('headers' in server ? { headers: redactNameValues(server.headers) } : {}),
        ...('env' in server ? { env: redactNameValues(server.env) } : {}),
      }
    : server;

/** A `systemPrompt` with every content block's text masked (the prompt is private; its shape stays visible). */
const redactSystemPrompt = (systemPrompt: unknown): unknown =>
  Predicate.isObject(systemPrompt)
    ? {
        ...systemPrompt,
        ...(Array.isArray(systemPrompt.content)
          ? {
              content: systemPrompt.content.map((block: unknown) =>
                Predicate.isObject(block) && 'text' in block ? { ...block, text: REDACTED } : block,
              ),
            }
          : {}),
      }
    : systemPrompt;

/** The Developer RPC log can replay the file reference without retaining a second copy of the embedded bytes. */
const pathImageReference = (block: unknown): unknown => {
  if (
    !Predicate.isObject(block) ||
    block.type !== 'image' ||
    !Predicate.isString(block.uri) ||
    !block.uri.startsWith('file:') ||
    !('data' in block)
  ) {
    return block;
  }
  const { data: _data, ...reference } = block;
  return reference;
};

/**
 * `message` with every `payload.mcpServers[]` credential value and the `payload.systemPrompt` text masked; anything else
 * is returned untouched. The two are independent: a `session/resume` may carry a system prompt and no `mcpServers`.
 */
export const redactRpcWireMessage = (message: unknown): unknown => {
  if (!Predicate.isObject(message) || !Predicate.isObject(message.payload)) {
    return message;
  }
  const { mcpServers, prompt, systemPrompt, update } = message.payload;
  const hasServers = Array.isArray(mcpServers);
  const hasPrompt = Predicate.isObject(systemPrompt);
  const promptReferences = Array.isArray(prompt) ? prompt.map(pathImageReference) : undefined;
  const updateContent = Predicate.isObject(update) ? update.content : undefined;
  const updateReference = pathImageReference(updateContent);
  const changedPrompt =
    Array.isArray(prompt) && promptReferences?.some((block, index) => block !== prompt[index]) === true;
  const changedUpdate = updateContent !== updateReference;
  if (!hasServers && !hasPrompt && !changedPrompt && !changedUpdate) {
    return message;
  }
  return {
    ...message,
    payload: {
      ...message.payload,
      ...(hasServers ? { mcpServers: mcpServers.map(redactServer) } : {}),
      ...(hasPrompt ? { systemPrompt: redactSystemPrompt(systemPrompt) } : {}),
      ...(changedPrompt ? { prompt: promptReferences } : {}),
      ...(changedUpdate && Predicate.isObject(update) ? { update: { ...update, content: updateReference } } : {}),
    },
  };
};
