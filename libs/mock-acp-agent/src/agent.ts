import type {
  AgentApp,
  AgentContext,
  NewSessionRequest,
  RequestPermissionRequest,
  SessionConfigOption,
  SessionNotification,
} from '@agentclientprotocol/sdk';
import { agent, methods, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk';

import { untilAborted } from './abort.ts';
import { makeGates } from './gates.ts';
import type { ConfigOption, Scenario, Step } from './scenario.ts';

export const RELEASE_GATE_METHOD = '_mock/release_gate';

type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';

type MutableConfigOption = { -readonly [K in keyof ConfigOption]: ConfigOption[K] };

type SessionState = {
  abort: AbortController | undefined;
  configOptions: MutableConfigOption[];
  history: Scenario['sessions'][string]['history'];
  mcpServers: NewSessionRequest['mcpServers'];
  turnsRun: number;
};

/** Resolves `true` after `ms`, `false` if `signal` aborts first. */
const sleep = (ms: number, signal: AbortSignal): Promise<boolean> =>
  untilAborted(signal, done => {
    const timer = setTimeout(done, ms);
    return () => {
      clearTimeout(timer);
    };
  });

/** Settles with `promise`, or `undefined` as soon as `signal` aborts (the late result is dropped). */
const orAborted = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T | undefined> =>
  new Promise<T | undefined>((resolve, reject) => {
    if (signal.aborted) {
      resolve(undefined);
      return;
    }
    const onAbort = () => {
      resolve(undefined);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });

const toWire = (option: MutableConfigOption): SessionConfigOption => ({
  ...option,
  options: option.options.map(entry => ({ ...entry })),
});

type PermissionResult = { readonly outcome: { readonly outcome: string; readonly optionId?: string } };

const textContent = (value: string) => ({ text: value, type: 'text' as const });

/** Talk to the Hub configured by the ACP client, as a real agent would. */
const callHubTool = async (
  servers: NewSessionRequest['mcpServers'],
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
) => {
  const server = servers.find(entry => entry.name === 'hoa-hub');
  if (server === undefined || !('type' in server) || server.type !== 'http') {
    throw new Error('Missing HTTP Hub server');
  }
  const send = async (message: object, sessionId?: string) =>
    await fetch(server.url, {
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      headers: {
        ...Object.fromEntries(server.headers.map(header => [header.name, header.value])),
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(sessionId === undefined ? {} : { 'mcp-session-id': sessionId }),
      },
      method: 'POST',
      signal,
    });
  const initialized = await send({
    id: 1,
    method: 'initialize',
    params: { capabilities: {}, clientInfo: { name: 'mock-acp', version: '0' }, protocolVersion: '2025-06-18' },
  });
  if (!initialized.ok) throw new Error('Hub refused initialization');
  await initialized.text();
  const sessionId = initialized.headers.get('mcp-session-id') ?? undefined;
  await send({ method: 'notifications/initialized' }, sessionId);
  const response = await send({ id: 2, method: 'tools/call', params: { arguments: args, name } }, sessionId);
  const body = await response.text();
  const event = body.split('\n').find(line => line.startsWith('data:'));
  const result = JSON.parse(event === undefined ? body : event.slice('data:'.length)) as {
    error?: unknown;
    result?: { isError?: boolean };
  };
  if (!response.ok || result.error !== undefined || result.result?.isError === true) {
    throw new Error('Hub tool call failed');
  }
  return result.result;
};

export const makeMockAgent = (scenario: Scenario): AgentApp => {
  const gates = makeGates();
  const sessions = new Map<string, SessionState>();
  let nextSessionIndex = 0;
  /** What the Client declared at `initialize`: `session.cursors`, and AIR `sessionRewind` (with the scenario enabling it). */
  let clientCursors = false;
  let rewindOffered = false;

  const openSession = (sessionId: string): SessionState => {
    const state: SessionState = {
      abort: undefined,
      configOptions: scenario.configOptions.map(option => ({ ...option })),
      history: [...(scenario.sessions[sessionId]?.history ?? [])],
      mcpServers: [],
      turnsRun: 0,
    };
    sessions.set(sessionId, state);
    return state;
  };

  const requireSession = (sessionId: string): SessionState => {
    const state = sessions.get(sessionId);
    if (state === undefined) {
      throw RequestError.invalidParams({ sessionId }, `unknown session "${sessionId}"`);
    }
    return state;
  };

  const update = (client: AgentContext, sessionId: string, body: Record<string, unknown>) =>
    client.notify(methods.client.session.update, { sessionId, update: body } as SessionNotification);

  /** Announces a `before:<messageId>` cursor for each user message (only when the Client declared `session.cursors`). */
  const announceCursors = async (client: AgentContext, sessionId: string, history: SessionState['history']) => {
    if (!clientCursors) return;
    for (const item of history.filter(entry => entry.role === 'user')) {
      // oxlint-disable-next-line no-await-in-loop -- announcement order is part of the contract
      await update(client, sessionId, {
        anchor: { messageId: item.messageId, position: 'before', type: 'user_message' },
        capabilities: rewindOffered ? { fork: {}, rewind: {} } : { fork: {} },
        cursorId: `before:${item.messageId}`,
        sessionUpdate: 'cursor_update',
      });
    }
  };

  const runStep = async (
    client: AgentContext,
    sessionId: string,
    step: Step,
    signal: AbortSignal,
    promptText: string,
  ): Promise<StopReason | undefined> => {
    switch (step.kind) {
      case 'message':
      case 'thought': {
        await update(client, sessionId, {
          content: textContent(step.text),
          ...(step.messageId === undefined ? {} : { messageId: step.messageId }),
          sessionUpdate: step.kind === 'message' ? 'agent_message_chunk' : 'agent_thought_chunk',
        });
        return undefined;
      }
      case 'toolCall': {
        await update(client, sessionId, {
          ...(step.toolKind === undefined ? {} : { kind: step.toolKind }),
          sessionUpdate: step.update === true ? 'tool_call_update' : 'tool_call',
          status: step.status,
          title: step.title,
          toolCallId: step.toolCallId,
        });
        return undefined;
      }
      case 'plan': {
        await update(client, sessionId, { entries: step.entries, sessionUpdate: 'plan' });
        return undefined;
      }
      case 'hubTool': {
        if (step.whenTextIncludes === undefined || promptText.includes(step.whenTextIncludes)) {
          const result = await callHubTool(requireSession(sessionId).mcpServers, step.name, step.args, signal);
          if (step.reportToolCall === true) {
            await update(client, sessionId, {
              rawInput: step.args,
              rawOutput: result,
              sessionUpdate: 'tool_call',
              status: 'completed',
              title: `hoa-hub/${step.name}`,
              toolCallId: crypto.randomUUID(),
            });
          }
        }
        return undefined;
      }
      case 'permission': {
        const response: unknown = await orAborted(
          client.request(methods.client.session.requestPermission, {
            options: step.options.map(option => ({ ...option })),
            sessionId,
            toolCall: { status: 'pending', title: step.title, toolCallId: step.toolCallId },
          } satisfies RequestPermissionRequest),
          signal,
        );
        if (response === undefined || (response as PermissionResult).outcome.outcome === 'cancelled') {
          return 'cancelled';
        }
        const selected = (response as PermissionResult).outcome.optionId;
        const option = step.options.find(candidate => candidate.optionId === selected);
        if (option?.kind === 'reject_once' || option?.kind === 'reject_always') {
          await update(client, sessionId, {
            sessionUpdate: 'tool_call_update',
            status: 'failed',
            toolCallId: step.toolCallId,
          });
          return 'end_turn';
        }
        return undefined;
      }
      case 'elicit': {
        const response = await orAborted(
          client.request(methods.client.elicitation.create, {
            message: step.message,
            mode: 'form',
            requestedSchema: { properties: step.properties, required: step.required, type: 'object' },
            sessionId,
          } as never),
          signal,
        );
        return response === undefined || response.action === 'cancel' ? 'cancelled' : undefined;
      }
      case 'delay': {
        return (await sleep(step.ms, signal)) ? undefined : 'cancelled';
      }
      case 'gate': {
        return (await gates.wait(step.name, signal)) ? undefined : 'cancelled';
      }
      case 'stop': {
        return step.reason;
      }
    }
  };

  const allocateSession = () => {
    const sessionId = scenario.sessionIds[nextSessionIndex];
    if (sessionId === undefined) {
      throw RequestError.invalidParams(
        { configured: scenario.sessionIds.length },
        `scenario configures ${scenario.sessionIds.length} session id(s); all handed out`,
      );
    }
    if (sessions.has(sessionId)) {
      throw RequestError.invalidParams({ sessionId }, `session "${sessionId}" already open`);
    }
    nextSessionIndex += 1;
    return { sessionId, state: openSession(sessionId) };
  };

  return (
    agent({ name: 'mock-acp-agent' })
      .onRequest(
        methods.agent.initialize,
        // Raw params: the SDK's own schema strips the unstable `session.cursors` client capability.
        (raw: unknown) =>
          raw as {
            clientCapabilities?: { _meta?: unknown; session?: { cursors?: unknown } };
          },
        ({ params }) => {
          const air = (
            params.clientCapabilities?._meta as
              | { jetbrains?: { air?: { version?: number; capabilities?: string[] } } }
              | undefined
          )?.jetbrains?.air;
          clientCursors = params.clientCapabilities?.session?.cursors !== undefined;
          rewindOffered =
            scenario.rewind !== undefined &&
            (air?.version ?? 0) >= 1 &&
            air?.capabilities?.includes('sessionRewind') === true;
          const meta = {
            ...(rewindOffered ? { jetbrains: { air: { version: 1, capabilities: ['sessionRewind'] } } } : {}),
            ...(scenario.steering === true ? { steering: { supported: true } } : {}),
          };
          return {
            ...(Object.keys(meta).length === 0 ? {} : { _meta: meta }),
            agentCapabilities: {
              loadSession: Object.keys(scenario.sessions).length > 0,
              ...scenario.agentCapabilities,
            },
            agentInfo: { name: 'mock-acp-agent', version: '0.0.0' },
            protocolVersion: PROTOCOL_VERSION,
          };
        },
      )
      // Only reached when a scenario advertises `sessionCapabilities.close`; `hangClose` leaves a prompted session's unanswered.
      .onRequest(methods.agent.session.close, ({ params }) =>
        // A session never prompted (a Client's config probe) still closes.
        scenario.hangClose === true && (sessions.get(params.sessionId)?.turnsRun ?? 0) > 0
          ? new Promise<never>(() => {
              // Never settles.
            })
          : {},
      )
      .onRequest(methods.agent.session.new, ({ params }) => {
        const { sessionId, state } = allocateSession();
        state.mcpServers = params.mcpServers;
        return { configOptions: state.configOptions.map(toWire), sessionId };
      })
      .onRequest(
        'session/fork',
        (raw: unknown) =>
          raw as { sessionId: string; _meta?: { jetbrains?: { air?: { fork?: { messageId?: string } } } } },
        async ({ client, params }) => {
          const source = requireSession(params.sessionId);
          const messageId = params._meta?.jetbrains?.air?.fork?.messageId;
          // Like the real adapter, only an agent message is a fork point (forks up to and including it).
          const index =
            messageId === undefined
              ? source.history.length - 1
              : source.history.findIndex(item => item.role === 'agent' && item.messageId === messageId);
          if (messageId !== undefined && index < 0) {
            throw RequestError.invalidParams({ messageId }, `Fork point message ${messageId} was not found`);
          }
          const { sessionId, state } = allocateSession();
          state.history = source.history.slice(0, index + 1);
          await announceCursors(client, sessionId, state.history);
          return { sessionId, configOptions: state.configOptions.map(toWire) };
        },
      )
      .onRequest(
        '_session/rewind',
        (raw: unknown) => raw as { sessionId: string; cursorId: string },
        ({ params }) => {
          const state = requireSession(params.sessionId);
          const index = state.history.findIndex(
            item => item.role === 'user' && `before:${item.messageId}` === params.cursorId,
          );
          if (index < 0) throw RequestError.invalidParams({ cursorId: params.cursorId }, 'unknown cursor');
          if (scenario.rewind?.refuse) return { rewound: false as const, reason: scenario.rewind.refuse };
          state.history = state.history.slice(0, index);
          return { rewound: true as const };
        },
      )
      .onRequest(methods.agent.session.list, ({ params }) => ({
        sessions: Object.keys(scenario.sessions).map(sessionId => ({ cwd: params.cwd ?? process.cwd(), sessionId })),
      }))
      .onRequest(methods.agent.session.load, async ({ client, params }) => {
        const existing = sessions.get(params.sessionId);
        if (existing === undefined && scenario.sessions[params.sessionId] === undefined) {
          throw RequestError.invalidParams({ sessionId: params.sessionId }, `unknown session "${params.sessionId}"`);
        }
        const state = existing ?? openSession(params.sessionId);
        state.mcpServers = params.mcpServers;
        for (const item of state.history) {
          // oxlint-disable-next-line no-await-in-loop -- replay order is part of the contract
          await update(client, params.sessionId, {
            content: textContent(item.text),
            messageId: item.messageId,
            sessionUpdate: item.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
          });
        }
        await announceCursors(client, params.sessionId, state.history);
        const replayInfo = scenario.sessions[params.sessionId]?.replayInfo;
        if (replayInfo !== undefined) {
          await update(client, params.sessionId, { ...replayInfo, sessionUpdate: 'session_info_update' });
        }
        return { configOptions: state.configOptions.map(toWire) };
      })
      .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
        const state = requireSession(params.sessionId);
        const option = state.configOptions.find(candidate => candidate.id === params.configId);
        if (params.configId === scenario.refusedConfigOption) {
          throw RequestError.invalidParams({ configId: params.configId }, 'Mock Agent refused the Config change');
        }
        if (option === undefined || typeof params.value !== 'string') {
          throw RequestError.invalidParams({ configId: params.configId }, `unknown select option "${params.configId}"`);
        }
        option.currentValue = params.value;
        return { configOptions: state.configOptions.map(toWire) };
      })
      .onRequest(methods.agent.session.prompt, async ({ client, params }) => {
        const state = requireSession(params.sessionId);
        const promptText = params.prompt.flatMap(block => (block.type === 'text' ? [block.text] : [])).join('\n');
        const turn = scenario.turns[state.turnsRun];
        if (turn === undefined) {
          throw RequestError.invalidParams(
            { turn: state.turnsRun + 1 },
            `scenario "${scenario.name}" has no turn ${state.turnsRun + 1} (it defines ${scenario.turns.length})`,
          );
        }
        state.turnsRun += 1;
        const abort = new AbortController();
        state.abort = abort;
        try {
          for (const step of turn.steps) {
            if (abort.signal.aborted) {
              return { stopReason: 'cancelled' as const };
            }
            // oxlint-disable-next-line no-await-in-loop -- steps are strictly ordered
            const stop = await runStep(client, params.sessionId, step, abort.signal, promptText);
            if (stop !== undefined) {
              return { stopReason: stop };
            }
          }
          return { stopReason: abort.signal.aborted ? ('cancelled' as const) : ('end_turn' as const) };
        } finally {
          state.abort = undefined;
        }
      })
      // A cancel with no turn in flight is a no-op, as in the protocol: it never carries over to a later prompt.
      .onNotification(methods.agent.session.cancel, ({ params }) => {
        if (!scenario.ignoreCancel) {
          sessions.get(params.sessionId)?.abort?.abort();
        }
      })
      .onNotification(
        RELEASE_GATE_METHOD,
        (raw: unknown) => {
          const name = (raw as { name?: unknown } | null)?.name;
          if (typeof name !== 'string') {
            throw new Error(`${RELEASE_GATE_METHOD} requires { name: string }`);
          }
          return name;
        },
        ({ params }) => {
          gates.release(params);
        },
      )
  );
};
