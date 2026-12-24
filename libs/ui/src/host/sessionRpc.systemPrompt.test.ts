import { resolve } from 'node:path';

/** System prompt on the wire: `session/new|load|resume` carry the standard `append` field only when asked and advertised. */
import { assert, describe, it } from '@effect/vitest';
import { createSession, forkSession, loadSession, resumeSession } from '@lib/orchestration/harness/sessionRpc';
import { SystemPromptRefused } from '@lib/orchestration/harness/sessionSystemPrompt';
import type { SessionSystemPrompt } from '@lib/orchestration/harness/sessionSystemPrompt';
import { Effect, Exit } from 'effect';

import { CODEX, installFakeAgent } from '../atoms/fakeAgent.testing.ts';
import type { SessionRequest } from '../atoms/fakeAgent.testing.ts';

const CWD = resolve('proj');

const PROMPT: SessionSystemPrompt = { name: 'Reviewer', text: '  Focus on security.\n' };
const WIRE = { content: [{ text: '  Focus on security.\n', type: 'text' }], mode: 'append' };

describe('System prompt on session requests', () => {
  it.effect('is sent as the exact append text on new, load and resume when advertised', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { requests, systemPrompt: true });

      const created = yield* createSession(CODEX, CWD, { systemPrompt: PROMPT });
      yield* loadSession(CODEX, 's1', CWD, { systemPrompt: PROMPT });
      yield* resumeSession(CODEX, 's2', CWD, { systemPrompt: PROMPT });

      assert.deepStrictEqual(
        requests.map(request => [request.rpc, request.params.systemPrompt]),
        [
          ['new', WIRE],
          ['load', WIRE],
          ['resume', WIRE],
        ],
      );
      assert.deepStrictEqual(created.systemPrompt, PROMPT);
    }),
  );

  it.effect('leaves the field absent without a prompt, even when advertised, and never on fork', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { requests, systemPrompt: true });

      const created = yield* createSession(CODEX, CWD);
      yield* loadSession(CODEX, 's1', CWD);
      yield* resumeSession(CODEX, 's2', CWD);
      yield* forkSession(CODEX, 's3', CWD);

      for (const { params } of requests) {
        assert.isFalse('systemPrompt' in params);
      }
      assert.isFalse('systemPrompt' in created);
    }),
  );

  it.effect('is refused before any request when the Agent does not advertise it', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { requests, systemPrompt: false });

      const refusals = [
        yield* createSession(CODEX, CWD, { systemPrompt: PROMPT }).pipe(Effect.flip),
        yield* loadSession(CODEX, 's1', CWD, { systemPrompt: PROMPT }).pipe(Effect.flip),
        yield* resumeSession(CODEX, 's2', CWD, { systemPrompt: PROMPT }).pipe(Effect.flip),
      ];
      for (const refused of refusals) {
        assert.instanceOf(refused, SystemPromptRefused);
        assert.strictEqual(refused.reason, 'unsupported');
        // Actionable, and never quotes the prompt's name or text.
        assert.include(refused.message, 'does not support system prompts');
        assert.notInclude(refused.message, 'Reviewer');
        assert.notInclude(refused.message, 'security');
      }
      assert.deepStrictEqual(requests, []);
    }),
  );

  it.effect('refuses blank text or a blank name without sending, but keeps surrounding whitespace in valid text', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { requests, systemPrompt: true });

      for (const systemPrompt of [
        { name: 'Reviewer', text: ' \n\t' },
        { name: '  ', text: 'Be brief.' },
      ]) {
        const exit = yield* Effect.exit(createSession(CODEX, CWD, { systemPrompt }));
        assert.isTrue(Exit.isFailure(exit));
      }
      assert.deepStrictEqual(requests, []);
    }),
  );
});
