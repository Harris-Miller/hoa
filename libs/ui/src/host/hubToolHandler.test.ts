/** A hub tool handler gets the app's registry and the Host services (what `sendPromptTurn` needs) with every call. */
import { assert, describe, it } from '@effect/vitest';
import { Notifier } from '@lib/context-services';
import { Effect, Exit, Schema } from 'effect';
import { Atom, AtomRegistry } from 'effect/reactivity';

import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { hubToolHandler, toolSuccess } from './hubToolHandler.ts';

describe('hubToolHandler', () => {
  it.effect('passes the registry and runs with Host services', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const counter = Atom.make(41);
      registry.set(counter, 42);
      const handler = hubToolHandler<'submit_handoff', { readonly n: number }>(
        Schema.Struct({ n: Schema.Number }),
        ({ n }, _caller, ctx) =>
          Effect.gen(function* () {
            const notifier = yield* Notifier;
            return toolSuccess<'submit_handoff'>({ message: `${n + ctx.registry.get(counter)} ${notifier.supported}` });
          }),
      );

      const result = yield* handler({ n: 1 }, { launchTarget: 'codex-acp', sessionId: 's' }, { registry });

      assert.deepStrictEqual(result, { isError: false, value: { message: '43 os' } });
    }).pipe(Effect.provide(mockHostLayer)),
  );

  it.effect('treats undecodable arguments as a defect, not a tool failure', () =>
    Effect.gen(function* () {
      const handler = hubToolHandler<'submit_handoff', { readonly n: number }>(
        Schema.Struct({ n: Schema.Number }),
        () => Effect.succeed(toolSuccess<'submit_handoff'>({ message: 'ran' })),
      );
      const result = yield* Effect.exit(
        handler(
          { n: 'x' },
          { launchTarget: 'codex-acp', sessionId: 's' },
          {
            registry: AtomRegistry.make(),
          },
        ),
      );
      assert.isTrue(Exit.isFailure(result));
    }).pipe(Effect.provide(mockHostLayer)),
  );
});
