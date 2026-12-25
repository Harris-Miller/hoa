/** The shape of a Harness-side hub tool handler, kept apart so feature modules can define one without import cycles. */
import type { HostServices } from '@lib/context-services';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { HUB_TOOL_RESULTS, HubToolName } from '@lib/orchestration/protocol';
import { Effect, Schema } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

/** The session whose credential made the call (the agent never names itself). */
export type HubToolCaller = { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string };

/**
 * What a handler answers: the tool's success or failure value, as its protocol schemas type it, so a handler returning
 * the wrong shape fails to compile. The hub validates the same value again on the wire.
 */
export type HubToolResult<Name extends HubToolName = HubToolName> = {
  [N in Name]:
    | { readonly isError: false; readonly value: (typeof HUB_TOOL_RESULTS)[N]['success']['Type'] }
    | { readonly isError: true; readonly value: (typeof HUB_TOOL_RESULTS)[N]['failure']['Type'] };
}[Name];

/** A tool's failure result. */
export const toolFailure = <Name extends HubToolName>(
  value: (typeof HUB_TOOL_RESULTS)[Name]['failure']['Type'],
): Extract<HubToolResult<Name>, { readonly isError: true }> =>
  ({ isError: true, value }) as Extract<HubToolResult<Name>, { readonly isError: true }>;

/** A tool's success result. */
export const toolSuccess = <Name extends HubToolName>(
  value: (typeof HUB_TOOL_RESULTS)[Name]['success']['Type'],
): Extract<HubToolResult<Name>, { readonly isError: false }> =>
  ({ isError: false, value }) as Extract<HubToolResult<Name>, { readonly isError: false }>;

/** What the Harness gives every handler besides the call itself: the app's atom registry (the one `hubAtom` runs in). */
export type HubToolContext = {
  readonly registry: AtomRegistry.AtomRegistry;
};

export type HubToolHandler<Name extends HubToolName = HubToolName> = (
  args: unknown,
  caller: HubToolCaller,
  ctx: HubToolContext,
) => Effect.Effect<HubToolResult<Name>, never, HostServices>;

/**
 * A handler whose `args` are decoded with the same schema the hub advertised. The hub rejects invalid arguments before
 * routing, so a mismatch here is skew between hub and Harness: a defect, not a tool failure.
 */
export const hubToolHandler =
  <Name extends HubToolName, A>(
    schema: Schema.Decoder<A>,
    run: (
      args: A,
      caller: HubToolCaller,
      ctx: HubToolContext,
    ) => Effect.Effect<HubToolResult<Name>, never, HostServices>,
  ): HubToolHandler<Name> =>
  (args, caller, ctx) =>
    Schema.decodeUnknownEffect(schema)(args).pipe(
      Effect.orDie,
      Effect.flatMap(decoded => run(decoded, caller, ctx)),
    );
