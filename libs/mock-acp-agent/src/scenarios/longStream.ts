import type { ScenarioDefinition } from '../scenario.ts';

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

const alphabet = 'abcdefghijklmnopqrstuvwxyz ';

/** Generated, deterministic chunk text of exactly `size` chars (no randomness: same params, same bytes). */
const chunkText = (index: number, size: number): string =>
  Array.from({ length: size }, (_, i) => alphabet[(index * 7 + i * 3) % alphabet.length]).join('');

/** Many small agent chunks in one turn, for streaming/virtualization perf work (#672). */
export const longStream: ScenarioDefinition = {
  description: 'One turn of many deterministic message chunks. Params: chunks (default 2000), chunkSize (default 40)',
  make: params => {
    const chunks = positiveInt(params, 'chunks', 2000);
    const chunkSize = positiveInt(params, 'chunkSize', 40);
    return {
      name: 'long-stream',
      turns: [
        {
          steps: Array.from({ length: chunks }, (_, index) => ({
            kind: 'message',
            messageId: 'long-stream-msg',
            text: chunkText(index, chunkSize),
          })),
        },
      ],
    };
  },
  name: 'long-stream',
};
