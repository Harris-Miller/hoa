import { supportsMcpHttp } from '@lib/orchestration/harness/agentCapabilities';
import {
  agentLaunchTargetLabel,
  knownLaunchTarget,
  MOUNTED_AGENT_LAUNCH_TARGETS,
} from '@lib/orchestration/harness/agentLaunchTarget';
/** The Hub adapter for the subagent tools: lists targets; spawn, wait and cancel decode args and call the Spawned subagent module. */
import {
  CancelSubagentArgs,
  ListSubagentTargetsArgs,
  SpawnSubagentArgs,
  WaitSubagentArgs,
} from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import { Path } from 'effect/Path';

import { cancelSubagent, spawnSubagent, waitSubagents } from '../atoms/spawnedSubagent/index.ts';
import { usableSubagentTarget } from '../atoms/subagentTargets.atoms.ts';
import { hubToolHandler, toolFailure, toolSuccess } from './hubToolHandler.ts';
import type { SubagentTargetInput } from './subagentTargets.ts';
import { describeSubagentTargets } from './subagentTargets.ts';

/** Launch targets (the caller's own included) the Harness could start a subagent on right now. */
export const listSubagentTargetsHandler = hubToolHandler<'list_subagent_targets', typeof ListSubagentTargetsArgs.Type>(
  ListSubagentTargetsArgs,
  (_args, _caller, { registry }) =>
    Effect.sync(() => {
      const targets: SubagentTargetInput[] = [];
      for (const launchTarget of MOUNTED_AGENT_LAUNCH_TARGETS) {
        const usable = usableSubagentTarget(registry, launchTarget);
        if (usable._tag === 'Usable') {
          targets.push({
            canSpawn: supportsMcpHttp(usable.snapshot.initializeResult),
            index: usable.index,
            label: agentLaunchTargetLabel(launchTarget),
            launchTarget,
          });
        }
      }
      return toolSuccess<'list_subagent_targets'>({ targets: describeSubagentTargets(targets) });
    }),
);

export const spawnSubagentHandler = hubToolHandler<'spawn_subagent', typeof SpawnSubagentArgs.Type>(
  SpawnSubagentArgs,
  (args, caller, { registry }) =>
    Effect.gen(function* () {
      const launchTarget = knownLaunchTarget(args.launchTarget);
      if (launchTarget === undefined) {
        return toolFailure<'spawn_subagent'>({
          message: `Unknown launch target ${JSON.stringify(args.launchTarget)}. Call list_subagent_targets for the valid ones.`,
          reason: 'unknown_launch_target',
        });
      }
      const path = yield* Path;
      const invalidDirectory = [
        ...(args.cwd === undefined ? [] : [args.cwd]),
        ...(args.additionalDirectories ?? []),
      ].find(directory => directory.includes('\0') || !path.isAbsolute(directory));
      if (invalidDirectory !== undefined) {
        return toolFailure<'spawn_subagent'>({
          message: 'cwd and additionalDirectories must be absolute paths without NUL characters.',
          reason: 'invalid_path',
        });
      }
      return yield* spawnSubagent(registry, caller, {
        additionalDirectories: args.additionalDirectories,
        configOptions: args.configOptions ?? {},
        cwd: args.cwd,
        description: args.description,
        launchTarget,
        runInBackground: args.runInBackground === true,
        task: args.task,
      });
    }).pipe(Effect.withSpan('spawnSubagent', { root: true })),
);

export const waitSubagentHandler = hubToolHandler<'wait_subagent', typeof WaitSubagentArgs.Type>(
  WaitSubagentArgs,
  (args, caller, { registry }) => waitSubagents(registry, caller, { ids: args.ids, timeoutMs: args.timeoutMs }),
);

export const cancelSubagentHandler = hubToolHandler<'cancel_subagent', typeof CancelSubagentArgs.Type>(
  CancelSubagentArgs,
  (args, caller, { registry }) => cancelSubagent(registry, caller, args.subagentId),
);
