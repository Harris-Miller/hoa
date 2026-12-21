import { parseArgs } from 'node:util';

export type CliCommand =
  | { readonly _tag: 'list' }
  | {
      readonly _tag: 'run';
      readonly params: Readonly<Record<string, string>>;
      readonly scenario: string;
      readonly sessionCount: number | undefined;
    }
  | { readonly _tag: 'usage'; readonly message: string };

export const usageText =
  'usage: node src/main.ts --scenario=<name> [--param=key=value ...] [--session-count=<n>] | --list-scenarios\n' +
  '  scenario defaults to $HOA_MOCK_ACP_SCENARIO, session count to $HOA_MOCK_ACP_SESSION_COUNT';

export const parseCli = (argv: readonly string[], env: Readonly<Record<string, string | undefined>>): CliCommand => {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        'list-scenarios': { type: 'boolean' },
        param: { multiple: true, type: 'string' },
        scenario: { type: 'string' },
        'session-count': { type: 'string' },
      },
      strict: true,
    }));
  } catch (error) {
    return { _tag: 'usage', message: error instanceof Error ? error.message : String(error) };
  }

  if (values['list-scenarios'] === true) {
    return { _tag: 'list' };
  }

  const scenario = values.scenario ?? env.HOA_MOCK_ACP_SCENARIO;
  if (scenario === undefined || scenario === '') {
    return { _tag: 'usage', message: 'missing scenario: pass --scenario=<name> or set HOA_MOCK_ACP_SCENARIO' };
  }

  const params: Record<string, string> = {};
  for (const entry of values.param ?? []) {
    const eq = entry.indexOf('=');
    if (eq <= 0) {
      return { _tag: 'usage', message: `invalid --param "${entry}": expected key=value` };
    }
    params[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  const rawCount = values['session-count'] ?? env.HOA_MOCK_ACP_SESSION_COUNT;
  const sessionCount = rawCount === undefined || rawCount === '' ? undefined : Number(rawCount);
  if (sessionCount !== undefined && !(Number.isInteger(sessionCount) && sessionCount > 0)) {
    return { _tag: 'usage', message: `invalid session count "${rawCount}": expected a positive integer` };
  }
  return { _tag: 'run', params, scenario, sessionCount };
};
