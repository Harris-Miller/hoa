import { RegistryContext } from '@effect/atom-react';
import type { UserSettings } from '@lib/hoa-home';
import type { SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { NO_AGENT_CAPABILITIES } from '@lib/orchestration/harness/agentCapabilities';
import type { AgentCapabilities } from '@lib/orchestration/harness/agentCapabilities';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { render } from '@testing-library/react';
import { Effect } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import type { ReactNode } from 'react';

import { CODEX, enableProviders } from '../../atoms/fakeAgent.testing.ts';
import { unwrapUserSettings, userSettingsDocumentAtom } from '../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { select } from '../../atoms/virtualSession.atoms.ts';

/**
 * Renders `ui` inside the themed registry with Codex `ready` and Session `s1` Selected, seeded from `session` and
 * `capabilities`. Callers wrap `ui` in `SessionChatSurfaceProvider` themselves, importing it after
 * `bindHostRuntime(createHostRuntime(mockHostLayer))` so the atoms bind to the mock host.
 */
export const renderInSessionChatSurface = (
  ui: ReactNode,
  options: {
    readonly capabilities?: Partial<AgentCapabilities>;
    /** The Session's Launch target (default Codex). */
    readonly launchTarget?: AgentLaunchTarget;
    readonly session?: Partial<SessionSnapshot>;
    /** User settings merged over the test's defaults (the document counts as loaded). */
    readonly settings?: UserSettings;
  } = {},
) =>
  Effect.gen(function* () {
    const launchTarget = options.launchTarget ?? CODEX;
    const registry = AtomRegistry.make();
    enableProviders(registry, [launchTarget]);
    registry.set(
      userSettingsDocumentAtom,
      AsyncResult.success({ ...unwrapUserSettings(registry.get(userSettingsDocumentAtom)), ...options.settings }),
    );
    updateHarnessSnapshot(registry, launchTarget, current => ({
      ...current,
      agentCapabilities: { ...NO_AGENT_CAPABILITIES, ...options.capabilities },
      phase: 'ready',
      sessions: { s1: { ...initialSessionSnapshot('s1', 'active'), ...options.session } },
    }));
    yield* select(registry, { _tag: 'Session', sessionId: 's1' });
    const view = render(<RegistryContext.Provider value={registry}>{ui}</RegistryContext.Provider>);
    return { registry, view };
  });
