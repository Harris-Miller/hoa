import { Readable, Writable } from 'node:stream';

import { ndJsonStream } from '@agentclientprotocol/sdk';

import { makeMockAgent } from './agent.ts';
import { parseCli, usageText } from './cli.ts';
import { withSessionCount } from './scenario.ts';
import { loadScenario, scenarios } from './scenarios/registry.ts';

// Stdout carries protocol traffic only; everything human-readable goes to stderr.
const log = (message: string): void => {
  process.stderr.write(`[mock-acp-agent] ${message}\n`);
};

const command = parseCli(process.argv.slice(2), process.env);

if (command._tag === 'list') {
  process.stderr.write(`${scenarios.map(s => `${s.name}\t${s.description}`).join('\n')}\n`);
  process.exit(0);
}

if (command._tag === 'usage') {
  log(`${command.message}\n${usageText}`);
  process.exit(2);
}

let scenario;
try {
  const loaded = loadScenario(command.scenario, command.params);
  scenario = { ...loaded, sessionIds: withSessionCount(loaded.sessionIds, command.sessionCount) };
} catch (error) {
  log(error instanceof Error ? error.message : String(error));
  process.exit(2);
}

log(`serving scenario "${scenario.name}"`);
const connection = makeMockAgent(scenario).connect(
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>),
);

// A pending delay timer must not keep the process alive after the client goes away.
await connection.closed;
process.exit(0);
