import {
  CancelSubagentArgs,
  CancelSubagentFailure,
  CancelSubagentSuccess,
  HUB_TOOL_NAMES,
  HUB_TOOL_RESULTS,
  ListSubagentTargetsFailure,
  ListSubagentTargetsSuccess,
  SpawnSubagentArgs,
  SpawnSubagentFailure,
  SpawnSubagentSuccess,
  SubmitHandoffArgs,
  SubmitHandoffFailure,
  SubmitHandoffParams,
  SubmitHandoffSuccess,
  WaitSubagentArgs,
  WaitSubagentFailure,
  WaitSubagentSuccess,
} from '@lib/orchestration/protocol';
import type { HubToolName } from '@lib/orchestration/protocol';
/**
 * The tools the hub advertises to agents. The hub owns these schemas (agents list tools before any call is routed), but
 * not their logic: every handler forwards to the Harness that owns the caller's credential, and validates the structured
 * result it sends back against the tool's success or failure schema.
 */
import { Effect, Schema } from 'effect';
import type { SchemaIssue } from 'effect';
import { Tool, Toolkit } from 'effect/ai';

import type { CallResult } from './state.ts';

export const SubmitHandoff = Tool.make('submit_handoff', {
  description:
    'Deliver the handoff document you were asked to write, as structured fields: goal, currentState and nextSteps are required; decisions, openQuestions, artifacts and notes are optional (do not also write the document in your reply). An invalid call (a missing or blank required field, or too much text) returns an error naming the problem and submits nothing: fix it and call again. Call this only when the user or Harness asked you to prepare a handoff; with no handoff requested, or after a document was already submitted, the call fails and nothing is submitted.',
  failure: SubmitHandoffFailure,
  failureMode: 'return',
  parameters: SubmitHandoffParams,
  success: SubmitHandoffSuccess,
}).annotate(Tool.Title, 'Submit Handoff');

export const ListSubagentTargets = Tool.make('list_subagent_targets', {
  description:
    "List the agent launch targets (providers) you can start a subagent on with spawn_subagent, your own included, with each one's models and their selectable config options (effort, mode, ...) and values. Call this before spawn_subagent to choose a launch target and config options; each target also says whether its child can use the Hub tools itself (can spawn). It takes no arguments and changes nothing.",
  failure: ListSubagentTargetsFailure,
  failureMode: 'return',
  parameters: Tool.EmptyParams,
  success: ListSubagentTargetsSuccess,
}).annotate(Tool.Title, 'List Subagent Targets');

export const SpawnSubagent = Tool.make('spawn_subagent', {
  description:
    "Start a subagent (child agent) on an explicit HOA launch target (provider), including your own, and give it a self-contained task. Pick its model and config options from list_subagent_targets. The child starts in your working directory (or the absolute `cwd` you pass) with a fresh context: it sees only the task you give it, not your conversation. By default this waits (foreground) and returns the child's record, whose `body` is its final message; a child that fails or is cancelled returns an error (reason child_failed or child_cancelled) that carries the child's record, and a child that ends without a message fails. With runInBackground: true it returns the child id immediately and the result arrives later as a <subagent-report> message. If a foreground wait hits its time limit, the child keeps running and this returns its record with status running: collect it with wait_subagent, or receive it later as a background report.",
  failure: SpawnSubagentFailure,
  failureMode: 'return',
  parameters: SpawnSubagentArgs,
  success: SpawnSubagentSuccess,
}).annotate(Tool.Title, 'Spawn Subagent');

export const CancelSubagent = Tool.make('cancel_subagent', {
  description:
    'Cancel (stop) the current work of a subagent you started with spawn_subagent, by its id. Only your own subagents; an unknown id is an error (reason unknown_subagent), and a subagent that already finished is left as it is. Cancelling is requested, not instant: the subagent stops shortly and then reports status cancelled (via wait_subagent or a background report).',
  failure: CancelSubagentFailure,
  failureMode: 'return',
  parameters: CancelSubagentArgs,
  success: CancelSubagentSuccess,
}).annotate(Tool.Title, 'Cancel Subagent');

export const WaitSubagent = Tool.make('wait_subagent', {
  description:
    "Wait for subagents you started with spawn_subagent (by id) and get each one's record, whose `body` is its final message, in the order of the ids. Use it to collect a foreground spawn_subagent that timed out, or a runInBackground one when you cannot continue without its result; otherwise its result arrives as a <subagent-report> message. A subagent that failed or was cancelled is returned with that status, not as an error. With no timeoutMs it waits, with no time limit, until every named subagent has finished. With timeoutMs it waits at most that long: a subagent still running then is returned with its status running and keeps running, so call wait_subagent again. Only your own subagents; an unknown id is an error (reason unknown_subagent).",
  failure: WaitSubagentFailure,
  failureMode: 'return',
  parameters: WaitSubagentArgs,
  success: WaitSubagentSuccess,
}).annotate(Tool.Title, 'Wait for Subagents');

export const HubToolkit = Toolkit.make(SubmitHandoff, ListSubagentTargets, SpawnSubagent, CancelSubagent, WaitSubagent);

type Handlers = Toolkit.HandlersFrom<typeof HubToolkit.tools>;

/** Every property name the schema itself declares: the only path segments safe to log. Record keys are not among them. */
export const declaredNames = (schema: Schema.Top): ReadonlySet<string> => {
  const names = new Set<string>();
  const seen = new Set<unknown>();
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null || seen.has(node)) {
      return;
    }
    seen.add(node);
    const { propertySignatures } = node as { propertySignatures?: readonly { name: PropertyKey }[] };
    for (const signature of propertySignatures ?? []) {
      names.add(String(signature.name));
    }
    for (const value of Object.values(node)) {
      walk(value);
    }
  };
  walk(schema.ast);
  return names;
};

/**
 * The property paths of an issue, never its values: a mismatch is logged with these and nothing the Harness sent. A
 * segment the schema does not declare (a record key, which may be private config) is `*`; array indexes are kept.
 */
export const issuePaths = (issue: SchemaIssue.Issue, safe: ReadonlySet<string>, prefix = ''): string[] => {
  switch (issue._tag) {
    case 'Pointer': {
      const segments = issue.path.map(key => (typeof key === 'number' || safe.has(String(key)) ? String(key) : '*'));
      return issuePaths(issue.issue, safe, `${prefix}/${segments.join('/')}`);
    }
    case 'Composite':
    case 'AnyOf': {
      return issue.issues.flatMap(inner => issuePaths(inner, safe, prefix));
    }
    case 'Filter':
    case 'Encoding': {
      return issuePaths(issue.issue, safe, prefix);
    }
    default: {
      return [`${prefix || '/'}:${issue._tag}`];
    }
  }
};

/**
 * A forwarding handler per tool: `forward` routes the call, and the result it comes back with is decoded against the
 * tool's success (or failure) schema. A mismatch is a defect: the agent gets MCP's internal error, the log gets the tool
 * and schema paths only.
 */
export const forwardingHandlers = (
  forward: (tool: HubToolName, args: unknown) => Effect.Effect<CallResult>,
): Handlers => {
  const handler =
    (tool: HubToolName) =>
    (args: unknown): Effect.Effect<unknown, unknown> => {
      const routed = Effect.flatMap(forward(tool, args), ({ isError, result }) => {
        const schema = isError ? HUB_TOOL_RESULTS[tool].failure : HUB_TOOL_RESULTS[tool].success;
        return Schema.decodeUnknownEffect(schema)(result).pipe(
          Effect.catchTag('SchemaError', error =>
            Effect.die(
              new Error(
                `Hub tool ${tool} returned a result that does not match its ${isError ? 'failure' : 'success'} schema at ${issuePaths(error.issue, declaredNames(schema)).join(', ')}`,
              ),
            ),
          ),
          Effect.flatMap(value => (isError ? Effect.fail(value) : Effect.succeed(value))),
        );
      });
      // The required fields are checked here, not by MCP parameter validation, so a bad call is a tool error the agent
      // can fix in the same turn. Nothing is routed, so a pending handoff is left untouched.
      return tool === 'submit_handoff'
        ? Schema.decodeUnknownEffect(SubmitHandoffArgs)(args).pipe(
            Effect.matchEffect({
              onFailure: error =>
                Effect.fail({
                  message: `Invalid submit_handoff arguments, nothing was submitted: ${error.message.replaceAll('\n', ' ')}. Every field must be a string (goal, currentState and nextSteps required); fix it and call again.`,
                  reason: 'invalid_arguments',
                }),
              onSuccess: () => routed,
            }),
          )
        : routed;
    };
  // Same shape for every tool (decoded params in, structured value out), so one generic handler fits each key of the toolkit.
  return Object.fromEntries(HUB_TOOL_NAMES.map(name => [name, handler(name)])) as unknown as Handlers;
};
