/**
 * The tools the hub advertises to agents. The hub owns these schemas (agents list tools before any call is routed), but
 * not their logic: every handler forwards to the Harness that owns the caller's credential.
 */
import { Effect, Schema } from 'effect';
import { Tool, Toolkit } from 'effect/ai';
import type { AiError } from 'effect/ai';

import {
  CancelSubagentArgs,
  HUB_TOOL_NAMES,
  SpawnSubagentArgs,
  SubmitHandoffArgs,
  WaitSubagentArgs,
} from './protocol.ts';
import type { HubToolName } from './protocol.ts';
import type { CallResult } from './state.ts';

const forwarded = { failure: Schema.String, failureMode: 'return', success: Schema.String } as const;

export const SubmitHandoff = Tool.make('submit_handoff', {
  ...forwarded,
  description:
    'Deliver the handoff document you were asked to write, as the whole document in the `document` argument (do not also write it in your reply). Call this exactly once, and only when the user or Harness asked you to prepare a handoff; with no handoff requested, or after a document was already submitted, the call fails and nothing is submitted.',
  parameters: SubmitHandoffArgs,
}).annotate(Tool.Title, 'Submit Handoff');

export const ListSubagentTargets = Tool.make('list_subagent_targets', {
  ...forwarded,
  description:
    "List the agent launch targets (providers) you can start a subagent on with spawn_subagent, your own included, with each one's models and their selectable config options (effort, mode, ...) and values. Call this before spawn_subagent to choose a launch target and config options; each target also says whether its child can use the Hub tools itself (can spawn). It takes no arguments and changes nothing.",
  parameters: Tool.EmptyParams,
}).annotate(Tool.Title, 'List Subagent Targets');

export const SpawnSubagent = Tool.make('spawn_subagent', {
  ...forwarded,
  description:
    "Start a subagent (child agent) on an explicit HOA launch target (provider), including your own, and give it a self-contained task. Pick its model and config options from list_subagent_targets. The child starts in your working directory with a fresh context: it sees only the task you give it, not your conversation. By default this waits (foreground) and returns the child's final message as the result; a child that fails, is cancelled or ends without a message returns an error instead. With runInBackground: true it returns the child id immediately and the result arrives later as a <subagent-report> message. If a foreground wait hits its time limit, the child keeps running and this returns a <subagent> element with its id and status running: collect it with wait_subagent, or receive it later as a background report.",
  parameters: SpawnSubagentArgs,
}).annotate(Tool.Title, 'Spawn Subagent');

export const CancelSubagent = Tool.make('cancel_subagent', {
  ...forwarded,
  description:
    'Cancel (stop) the current work of a subagent you started with spawn_subagent, by its id. Only your own subagents; an unknown id is an error, and a subagent that already finished is left as it is. Cancelling is requested, not instant: the subagent stops shortly and then reports status cancelled (via wait_subagent or a background report).',
  parameters: CancelSubagentArgs,
}).annotate(Tool.Title, 'Cancel Subagent');

export const WaitSubagent = Tool.make('wait_subagent', {
  ...forwarded,
  description:
    "Wait for subagents you started with spawn_subagent (by id) and get each one's final message. Use it to collect a foreground spawn_subagent that timed out, or a runInBackground one when you cannot continue without its result; otherwise its result arrives as a <subagent-report> message. With no timeoutMs it waits, with no time limit, until every named subagent has finished. With timeoutMs it waits at most that long: a subagent still running then is returned with its status running and keeps running, so call wait_subagent again. Only your own subagents; an unknown id is an error.",
  parameters: WaitSubagentArgs,
}).annotate(Tool.Title, 'Wait for Subagents');

export const HubToolkit = Toolkit.make(SubmitHandoff, ListSubagentTargets, SpawnSubagent, CancelSubagent, WaitSubagent);

type Handlers = Toolkit.HandlersFrom<typeof HubToolkit.tools>;

/** A forwarding handler per tool: `forward` routes the call and its result becomes the tool result. */
export const forwardingHandlers = (
  forward: (tool: HubToolName, args: unknown) => Effect.Effect<CallResult>,
): Handlers => {
  const handler =
    (tool: HubToolName) =>
    (args: unknown): Effect.Effect<string, string | AiError.AiError> =>
      Effect.flatMap(forward(tool, args), result =>
        result.isError ? Effect.fail(result.text) : Effect.succeed(result.text),
      );
  // Same shape for every tool (decoded params in, text out), so one generic handler fits each key of the toolkit.
  return Object.fromEntries(HUB_TOOL_NAMES.map(name => [name, handler(name)])) as unknown as Handlers;
};
