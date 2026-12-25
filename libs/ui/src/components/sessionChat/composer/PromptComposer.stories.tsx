import { RegistryContext } from '@effect/atom-react';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { NO_AGENT_CAPABILITIES } from '@lib/orchestration/harness/agentCapabilities';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigOptionIndex } from '@lib/orchestration/harness/configProbe';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Exit, Scope } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { useEffect, useMemo } from 'react';

import { commandCatalogAtom, configOptionIndexAtom, selectedAtom } from '../../../atoms/backendState.atoms.ts';
import { CLAUDE, CODEX, enableProviders, installFakeAgent, installFakeHub } from '../../../atoms/fakeAgent.testing.ts';
import {
  unwrapUserSettings,
  userSettingsDocumentAtom,
} from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { ensureVirtual } from '../../../atoms/virtualSession.atoms.ts';
import { setHubAvailability } from '../../../host/hubConnection.ts';
import { beginMcp } from '../../../host/hubSessions.ts';
import { SessionChatSurfaceProvider } from '../SessionChatSurfaceProvider.tsx';
import { Composer } from './Composer.tsx';
import claudeCommandCatalog from './fixtures/claude.commandCatalog.json' with { type: 'json' };
import claudeConfigOptionIndex from './fixtures/claude.configOptionIndex.json' with { type: 'json' };
import codexCommandCatalog from './fixtures/codex.commandCatalog.json' with { type: 'json' };
import codexConfigOptionIndex from './fixtures/codex.configOptionIndex.json' with { type: 'json' };

const withUltracode = (index: ConfigOptionIndex): ConfigOptionIndex => ({
  ...index,
  byModel: Object.fromEntries(
    Object.entries(index.byModel).map(([modelId, row]) => [
      modelId,
      [...row, { currentValue: false, id: 'ultracode', name: 'Ultracode', type: 'boolean' } as const],
    ]),
  ),
});

/**
 * The whole Prompt Composer (editor, chip row, send button, menus, banners) on the real Atoms, seeded from provider
 * snapshots of `~/.hoa/providers/*` (`./fixtures`, personal skills stripped from the command catalogs). Nothing talks to
 * an agent. `NewSession` is a Virtual session with nothing chosen yet (provider included). `ActiveSession` is a Session
 * with the provider's default-model row as its configuration and its slash commands; **Controls** pick the provider,
 * whether a prompt is in flight (Send becomes Stop; with text typed it becomes Steer / Queue) and the mid-turn send
 * mode. Picking Config values there needs a live agent. Antigravity and Cursor have no cached data.
 * Claude's cached index does not advertise `ultracode`, so every Claude row gets that boolean added to show the row.
 */
const meta = { parameters: { layout: 'padded' }, title: 'Prompt Composer/Prompt Composer' };
export default meta;

type Provider = 'claude' | 'codex';

const PROVIDERS = {
  claude: {
    catalog: claudeCommandCatalog,
    index: withUltracode(claudeConfigOptionIndex as unknown as ConfigOptionIndex),
    launchTarget: CLAUDE,
  },
  codex: {
    catalog: codexCommandCatalog,
    index: codexConfigOptionIndex as unknown as ConfigOptionIndex,
    launchTarget: CODEX,
  },
} as const satisfies Record<Provider, { catalog: unknown; index: ConfigOptionIndex; launchTarget: AgentLaunchTarget }>;

const buildRegistry = () => {
  const registry = AtomRegistry.make();
  enableProviders(registry, [CLAUDE, CODEX]);
  for (const provider of Object.values(PROVIDERS)) {
    registry.set(configOptionIndexAtom(provider.launchTarget), provider.index);
    registry.set(commandCatalogAtom(provider.launchTarget), provider.catalog);
    updateHarnessSnapshot(registry, provider.launchTarget, current => ({
      ...current,
      agentCapabilities: { ...NO_AGENT_CAPABILITIES, promptImage: true, sessionFork: true, steeringSupported: true },
      phase: 'ready',
    }));
  }
  return registry;
};

const Surface = ({ registry }: { readonly registry: AtomRegistry.AtomRegistry }) => (
  <RegistryContext.Provider value={registry}>
    <SessionChatSurfaceProvider onClientError={console.error}>
      <div className="mx-auto w-full max-w-3xl pt-48">
        <Composer />
      </div>
    </SessionChatSurfaceProvider>
  </RegistryContext.Provider>
);

const NewSessionHarness = () => {
  const registry = useMemo(() => buildRegistry(), []);
  useEffect(() => {
    Effect.runPromise(ensureVirtual(registry, { cwd: '/Users/dev/project' })).catch(console.error);
  }, [registry]);
  return <Surface registry={registry} />;
};

type ActiveSessionArgs = {
  readonly experimentalHandoff: boolean;
  readonly hubActive: boolean;
  readonly midTurnSend: 'queue' | 'steer';
  readonly promptInFlight: boolean;
  readonly provider: Provider;
};

const ActiveSessionHarness = ({
  experimentalHandoff,
  hubActive,
  midTurnSend,
  promptInFlight,
  provider,
}: ActiveSessionArgs) => {
  const registry = useMemo(() => buildRegistry(), []);
  const { catalog, index, launchTarget } = PROVIDERS[provider];

  // Steering is an `_session/steering` RPC, so a fake agent answers it (`injected`); without one Steer fails and the
  // Composer puts the draft back.
  useEffect(() => {
    const scope = Scope.makeUnsafe();
    Effect.runPromise(installFakeAgent([], {}, launchTarget).pipe(Scope.provide(scope))).catch(console.error);
    return () => {
      Effect.runFork(Scope.close(scope, Exit.void));
    };
  }, [launchTarget]);

  // Handoff needs the hub: connected and bound to this session, or unavailable with a reason.
  useEffect(() => {
    if (!hubActive) {
      setHubAvailability({ _tag: 'unavailable', reason: 'The HOA hub is not running' });
      return undefined;
    }
    const scope = Scope.makeUnsafe();
    Effect.runPromise(
      Effect.gen(function* () {
        yield* installFakeHub([]);
        const mcp = yield* beginMcp(launchTarget, true);
        yield* mcp.bind('s1');
      }).pipe(Scope.provide(scope)),
    ).catch(console.error);
    return () => {
      Effect.runFork(Scope.close(scope, Exit.void));
    };
  }, [hubActive, launchTarget]);

  useEffect(() => {
    registry.set(
      userSettingsDocumentAtom,
      AsyncResult.success({
        ...unwrapUserSettings(registry.get(userSettingsDocumentAtom)),
        appOrchestratedAgentsEnabled: experimentalHandoff,
        midTurnSend,
      }),
    );
  }, [experimentalHandoff, midTurnSend, registry]);

  useEffect(() => {
    updateHarnessSnapshot(registry, launchTarget, current => ({
      ...current,
      sessions: {
        s1: {
          ...initialSessionSnapshot('s1', 'active'),
          availableCommands: catalog.commands,
          configuration: index.byModel[index.defaultModelId] ?? [],
          cwd: '/Users/dev/project',
          ...(promptInFlight ? { pendingClientRequest: 'prompt' as const } : {}),
        },
      },
    }));
    registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  }, [catalog, index, launchTarget, promptInFlight, registry]);

  return <Surface registry={registry} />;
};

/** A Virtual session with nothing chosen: pick the provider, model, effort and the rest from the chip row. */
export const NewSession = () => <NewSessionHarness />;

/** A Session on the provider's default model. Type text with a prompt in flight to see Stop turn into Steer / Queue. */
export const ActiveSession = (args: ActiveSessionArgs) => <ActiveSessionHarness key={args.provider} {...args} />;
ActiveSession.args = {
  experimentalHandoff: true,
  hubActive: true,
  midTurnSend: 'steer',
  promptInFlight: false,
  provider: 'claude',
} satisfies ActiveSessionArgs;
ActiveSession.argTypes = {
  hubActive: {
    control: 'boolean',
    description: 'The HOA hub is connected and bound to the session. Off: Handoff is disabled with a reason.',
  },
  experimentalHandoff: {
    control: 'boolean',
    description: 'The "Experimental: Handoff" user setting; the Handoff button is hidden while it is off.',
  },
  midTurnSend: {
    control: 'inline-radio',
    description: 'What typed text does while a prompt is in flight: Steer the turn, or Queue it as the next prompt.',
    options: ['steer', 'queue'],
  },
  promptInFlight: { control: 'boolean', description: 'Send becomes Stop while a prompt turn is running.' },
  provider: { control: 'inline-radio', options: ['claude', 'codex'] },
};
