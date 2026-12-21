import type { Scenario, ScenarioDefinition } from '../scenario.ts';
import { decodeScenario } from '../scenario.ts';
import { basicStream } from './basicStream.ts';
import { cancelMidstream } from './cancelMidstream.ts';
import { elicitation } from './elicitation.ts';
import { loadHistory } from './loadHistory.ts';
import { longStream } from './longStream.ts';
import { permission } from './permission.ts';

export const scenarios: readonly ScenarioDefinition[] = [
  basicStream,
  loadHistory,
  cancelMidstream,
  permission,
  elicitation,
  longStream,
];

/** Looks up by name, builds with `params`, and validates; throws with the known names on a miss. */
export const loadScenario = (name: string, params: Readonly<Record<string, string>>): Scenario => {
  const definition = scenarios.find(candidate => candidate.name === name);
  if (definition === undefined) {
    throw new Error(`unknown scenario "${name}". Known: ${scenarios.map(candidate => candidate.name).join(', ')}`);
  }
  return decodeScenario({ ...(definition.make(params) as object), name: definition.name });
};
