import type { ScenarioDefinition, Step } from '../scenario.ts';

const positiveInt = (params: Readonly<Record<string, string>>, key: string, fallback: number): number => {
  const raw = params[key];
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`--param ${key}=${raw}: expected a positive integer`);
  }
  return value;
};

const nonNegativeInt = (params: Readonly<Record<string, string>>, key: string, fallback: number): number => {
  const raw = params[key];
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`--param ${key}=${raw}: expected a non-negative integer`);
  }
  return value;
};

const alphabet = 'abcdefghijklmnopqrstuvwxyz ';

/** Generated, deterministic chunk text of exactly `size` chars (no randomness: same params, same bytes). */
const chunkText = (index: number, size: number): string =>
  Array.from({ length: size }, (_, i) => alphabet[(index * 7 + i * 3) % alphabet.length]).join('');

/** One deterministic Markdown section: heading, paragraph, list, code fence and table, separated by blank lines. */
const markdownSection = (index: number): string =>
  [
    `## Section ${String(index)}`,
    '',
    `Paragraph ${String(index)} with **bold**, \`inline code\` and a [link](https://example.com/${String(index)}) in running text that goes on long enough to wrap across a few lines of the transcript.`,
    '',
    `- first item of ${String(index)}`,
    `- second item with *emphasis*`,
    '  - nested item',
    '',
    '```ts',
    `export const value${String(index)} = (input: number): number => input * ${String(index)};`,
    '```',
    '',
    '| key | value |',
    '| --- | --- |',
    `| row | ${String(index)} |`,
    '',
    '',
  ].join('\n');

/** `length` chars of repeated Markdown sections, cut mid-token like a real stream. */
const markdownText = (length: number): string => {
  const parts: string[] = [];
  let total = 0;
  for (let index = 0; total < length; index += 1) {
    const section = markdownSection(index);
    parts.push(section);
    total += section.length;
  }
  return parts.join('').slice(0, length);
};

/**
 * Many small agent chunks in one turn, for streaming/virtualization perf work (#672). Optional `history` pairs of a
 * completed tool call and a short message come first (a long transcript), then `startDelayMs` of quiet, then the
 * stream. `markdown=true` streams Markdown sections instead of plain words, and `chunkDelayMs` paces the chunks.
 */
export const longStream: ScenarioDefinition = {
  description:
    'One turn of many deterministic message chunks. Params: chunks (2000), chunkSize (40), markdown (false), chunkDelayMs (0), history (0 tool-call/message pairs before the stream), startDelayMs (0)',
  make: params => {
    const chunks = positiveInt(params, 'chunks', 2000);
    const chunkSize = positiveInt(params, 'chunkSize', 40);
    const history = nonNegativeInt(params, 'history', 0);
    const chunkDelayMs = nonNegativeInt(params, 'chunkDelayMs', 0);
    const startDelayMs = nonNegativeInt(params, 'startDelayMs', 0);
    const markdown = params.markdown === 'true';
    const full = markdown ? markdownText(chunks * chunkSize) : undefined;
    const historySteps: Step[] = Array.from({ length: history }, (_, index): Step[] => [
      {
        kind: 'toolCall',
        status: 'completed',
        title: `Read file ${String(index)}`,
        toolCallId: `history-tool-${String(index)}`,
      },
      { kind: 'message', messageId: `history-msg-${String(index)}`, text: `History message ${String(index)}.` },
    ]).flat();
    const streamSteps: Step[] = Array.from({ length: chunks }, (_, index): Step[] => {
      const step: Step = {
        kind: 'message',
        messageId: 'long-stream-msg',
        text: full === undefined ? chunkText(index, chunkSize) : full.slice(index * chunkSize, (index + 1) * chunkSize),
      };
      return chunkDelayMs > 0 ? [step, { kind: 'delay', ms: chunkDelayMs }] : [step];
    }).flat();
    return {
      turns: [
        {
          steps: [
            ...historySteps,
            ...(startDelayMs > 0 ? [{ kind: 'delay', ms: startDelayMs } satisfies Step] : []),
            ...streamSteps,
          ],
        },
      ],
    };
  },
  name: 'long-stream',
};
