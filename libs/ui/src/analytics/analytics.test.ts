import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';

import { createChatAtoms } from '../atoms/chat.atoms.ts';
import { createComposerAtoms } from '../atoms/composer.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from '../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../atoms/harnessSnapshot.ts';
import { seedHub } from '../atoms/hubProjects.testing.ts';
import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { createProjectsAtoms } from '../atoms/projects.atoms.ts';
import { projectsAtom } from '../atoms/projectsState.atoms.ts';
import { runAtomFn } from '../atoms/runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from '../atoms/sessionLifecycle.atoms.ts';
import { createTranscriptPreviewAtoms } from '../atoms/transcriptPreview.atoms.ts';
import { createVirtualSessionAtoms } from '../atoms/virtualSession.atoms.ts';
import { createWorkstreamActionAtoms } from '../atoms/workstreamActions.atoms.ts';
import { createWorkstreamIn } from '../atoms/workstreamActions.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import type { PendingElicitation, PendingPermission } from '../host/pendingInteractions.ts';
import { appOpened, sessionArchived } from './catalog.ts';
import { makeRecordingAnalytics, summarize } from './recordingAnalytics.testing.ts';
import { captureAppOpened, trackEvent } from './trackEvent.ts';

/** Planted in every free-text field the triggers can see; it must reach no event. */
const MARKER = 'CANARY-free-text-marker';

const setup = Effect.fnUntraced(function* () {
  const recording = makeRecordingAnalytics();
  const hostBag = createHostRuntime(Layer.merge(mockHostLayer, recording.layer));
  const registry = yield* freshRegistry;
  const calls: string[] = [];
  yield* installFakeAgent(calls);
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    phase: 'ready',
    sessionHistory: [{ cwd: `/${MARKER}`, sessionId: 's1', title: MARKER }],
    sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: `/${MARKER}` } },
  }));
  advertise(registry, CODEX, {});
  const lifecycle = createSessionLifecycleAtoms(hostBag);
  const chat = createChatAtoms(hostBag);
  const projectAtoms = createProjectsAtoms(hostBag);
  const workstreamAtoms = createWorkstreamActionAtoms(hostBag);
  const transcriptPreview = createTranscriptPreviewAtoms(hostBag);
  return { chat, events: recording.events, lifecycle, projectAtoms, registry, transcriptPreview, workstreamAtoms };
});

const target = { launchTarget: CODEX, sessionId: 's1' };

describe('trackEvent', () => {
  it.effect('captures once the action succeeded', () =>
    Effect.gen(function* () {
      const recording = makeRecordingAnalytics();
      yield* Effect.succeed(1).pipe(trackEvent(sessionArchived(CODEX)), Effect.provide(recording.layer));
      assert.deepStrictEqual(summarize(recording.events), [
        { name: 'session_archived', properties: { launch_target: CODEX } },
      ]);
    }),
  );

  it.effect('captures nothing when the action fails', () =>
    Effect.gen(function* () {
      const recording = makeRecordingAnalytics();
      yield* Effect.flip(Effect.fail('boom').pipe(trackEvent(sessionArchived(CODEX)), Effect.provide(recording.layer)));
      assert.deepStrictEqual(recording.events, []);
    }),
  );

  it.effect('app_opened carries no properties', () =>
    Effect.gen(function* () {
      const recording = makeRecordingAnalytics();
      yield* captureAppOpened.pipe(Effect.provide(recording.layer));
      assert.deepStrictEqual(summarize(recording.events), [{ name: appOpened().name, properties: {} }]);
    }),
  );
});

describe('action triggers', () => {
  it.effect('setting and clearing a Workstream default capture one event each, and a failed set none', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* seedHub(s.registry);
      const ws = yield* createWorkstreamIn(s.registry, MARKER);
      const { setWorkstreamDefaultAtomFn } = s.workstreamAtoms;
      const cwd = resolve(MARKER);
      yield* runAtomFn(s.registry, setWorkstreamDefaultAtomFn, {
        id: ws.id,
        value: { additionalDirectories: [], cwd },
      });
      // A relative folder is rejected by the store: nothing is captured.
      yield* Effect.exit(
        runAtomFn(s.registry, setWorkstreamDefaultAtomFn, {
          id: ws.id,
          value: { additionalDirectories: [], cwd: MARKER },
        }),
      );
      yield* runAtomFn(s.registry, setWorkstreamDefaultAtomFn, { id: ws.id, value: null });
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'workstream_default_changed', properties: { action: 'set' } },
        { name: 'workstream_default_changed', properties: { action: 'cleared' } },
      ]);
      assert.notInclude(JSON.stringify(summarize(s.events)), MARKER);
    }).pipe(Effect.scoped),
  );

  it.effect('selecting a Transcript preview scenario records its id only', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.transcriptPreview.selectPreviewScenarioAtomFn, 'empty');
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'transcript_preview_scenario_selected', properties: { scenario: 'empty' } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('using a Transcript preview step control records the control only', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.transcriptPreview.stepPreviewAtomFn, 'next');
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'transcript_preview_stepped', properties: { control: 'next' } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('toggling an Agent thought records the resulting state only', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.chat.toggleAgentThoughtAtomFn, 'expanded');
      yield* runAtomFn(s.registry, s.chat.toggleAgentThoughtAtomFn, 'collapsed');
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'agent_thought_toggled', properties: { state: 'expanded' } },
        { name: 'agent_thought_toggled', properties: { state: 'collapsed' } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('Handoff destination creation records one event only when a Project is created', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* seedHub(s.registry);
      yield* runAtomFn(s.registry, s.projectAtoms.ensureProjectForPathAtomFn, join('home', 'handoff'));
      yield* runAtomFn(s.registry, s.projectAtoms.ensureProjectForPathAtomFn, join('home', 'handoff'));
      assert.deepStrictEqual(summarize(s.events), [{ name: 'project_created', properties: { kind: 'directory' } }]);
    }).pipe(Effect.scoped),
  );
  it.effect('archive, unarchive, delete and Project archive capture their events, and nothing free-text', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.lifecycle.archiveSessionAtomFn, target);
      yield* runAtomFn(s.registry, s.lifecycle.unarchiveSessionAtomFn, target);
      const { projects } = yield* seedHub(s.registry, [`/${MARKER}`]);
      yield* runAtomFn(s.registry, s.lifecycle.archiveProjectAtomFn, projects[0].id);
      yield* runAtomFn(s.registry, s.lifecycle.deleteSessionAtomFn, target);
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'session_archived', properties: { launch_target: CODEX } },
        { name: 'session_unarchived', properties: { launch_target: CODEX } },
        { name: 'project_archived', properties: {} },
        { name: 'session_deleted', properties: { launch_target: CODEX } },
      ]);
      assert.notInclude(JSON.stringify(summarize(s.events)), MARKER);
    }).pipe(Effect.scoped),
  );

  it.effect('Project create, rename, pin, unpin and unarchive capture their events, and nothing free-text', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* seedHub(s.registry);
      const { projectAtoms: atoms } = s;
      yield* runAtomFn(s.registry, atoms.createProjectAtomFn, {
        _tag: 'directory',
        additionalDirectories: [],
        cwd: `/${MARKER}`,
        name: MARKER,
      });
      const [project] = s.registry.get(projectsAtom);
      yield* runAtomFn(s.registry, atoms.renameProjectAtomFn, { name: `${MARKER}-2`, projectId: project.id });
      yield* runAtomFn(s.registry, atoms.pinProjectAtomFn, project.id);
      yield* runAtomFn(s.registry, atoms.unpinProjectAtomFn, project.id);
      yield* runAtomFn(s.registry, s.lifecycle.archiveProjectAtomFn, project.id);
      yield* runAtomFn(s.registry, atoms.unarchiveProjectAtomFn, project.id);
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'project_created', properties: { kind: 'directory' } },
        { name: 'project_renamed', properties: {} },
        { name: 'project_pinned', properties: {} },
        { name: 'project_unpinned', properties: {} },
        { name: 'project_archived', properties: {} },
        { name: 'project_unarchived', properties: {} },
      ]);
      assert.notInclude(JSON.stringify(summarize(s.events)), MARKER);
    }).pipe(Effect.scoped),
  );

  it.effect('bulk archive and unarchive capture one event per Session', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.lifecycle.archiveSessionsAtomFn, [target, target]);
      yield* runAtomFn(s.registry, s.lifecycle.unarchiveSessionsAtomFn, [target]);
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'session_archived', properties: { launch_target: CODEX } },
        { name: 'session_archived', properties: { launch_target: CODEX } },
        { name: 'session_unarchived', properties: { launch_target: CODEX } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('rename never carries the title', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      advertise(s.registry, CODEX, { _meta: { jetbrains: { air: { capabilities: ['sessionIndex'], version: 1 } } } });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        agentCapabilities: { ...current.agentCapabilities, sessionRename: true },
      }));
      yield* runAtomFn(s.registry, s.lifecycle.renameSessionAtomFn, { ...target, title: MARKER });
      assert.notInclude(JSON.stringify(summarize(s.events)), MARKER);
      assert.deepStrictEqual(summarize(s.events), [{ name: 'session_renamed', properties: { launch_target: CODEX } }]);
    }).pipe(Effect.scoped),
  );

  it.effect('cancelling a prompt captures prompt_cancelled with the launch target only', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingClientRequest: 'prompt' } },
      }));
      yield* runAtomFn(s.registry, s.chat.cancelPromptAtomFn, target);
      assert.deepStrictEqual(summarize(s.events), [{ name: 'prompt_cancelled', properties: { launch_target: CODEX } }]);
    }).pipe(Effect.scoped),
  );

  it.effect('cancelling a subagent captures subagent_cancelled with the launch target only', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        subagents: {
          c1: {
            capabilities: { cancel: {} },
            kind: 'native',
            parentSessionId: 's1',
            sessionId: 'c1',
            transcript: current.sessions.s1.transcript,
          },
        },
      }));
      yield* runAtomFn(s.registry, s.chat.cancelSubagentAtomFn, { launchTarget: CODEX, sessionId: 'c1' });
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'subagent_cancelled', properties: { launch_target: CODEX } },
      ]);
      yield* runAtomFn(s.registry, s.chat.cancelSubagentAtomFn, { launchTarget: CODEX, sessionId: 'missing' });
      assert.strictEqual(s.events.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('skipped actions (nothing to cancel, unusable backend) capture nothing', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.chat.cancelPromptAtomFn, target);
      updateHarnessSnapshot(s.registry, CODEX, current => ({ ...current, phase: 'connecting' }));
      yield* runAtomFn(s.registry, s.lifecycle.forkSessionAtomFn, { ...target, cwd: '/w' });
      yield* runAtomFn(s.registry, s.lifecycle.renameSessionAtomFn, { ...target, title: 't' });
      assert.deepStrictEqual(s.events, []);
    }).pipe(Effect.scoped),
  );

  it.effect('didAct false captures nothing', () =>
    Effect.gen(function* () {
      const recording = makeRecordingAnalytics();
      yield* Effect.succeed(false).pipe(trackEvent(sessionArchived(CODEX), Boolean), Effect.provide(recording.layer));
      assert.deepStrictEqual(recording.events, []);
    }),
  );

  it.effect('permission and elicitation replies carry only the option kind / mode and action', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const pendingPermission: PendingPermission = {
        request: {
          options: [{ kind: 'allow_once', name: MARKER, optionId: MARKER }],
          sessionId: 's1',
          toolCall: { title: MARKER, toolCallId: MARKER },
        } as unknown as PendingPermission['request'],
        resolve: () => undefined,
        sessionId: 's1',
      };
      const pendingElicitation: PendingElicitation = {
        id: 'e1',
        request: { message: MARKER, mode: 'form' },
        resolve: () => undefined,
        sessionId: 's1',
      };
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingElicitation, pendingPermission } },
      }));
      yield* runAtomFn(s.registry, s.chat.respondPermissionAtomFn, { ...target, optionId: MARKER });
      yield* runAtomFn(s.registry, s.chat.respondElicitationAtomFn, {
        ...target,
        response: { action: 'decline' },
      });
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'permission_responded', properties: { option_kind: 'allow_once' } },
        { name: 'elicitation_responded', properties: { action: 'decline', mode: 'form' } },
      ]);
      assert.notInclude(JSON.stringify(summarize(s.events)), MARKER);
    }).pipe(Effect.scoped),
  );

  it.effect('fork captures session_forked with the launch target only', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      advertise(s.registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { fork: {} } } });
      yield* runAtomFn(s.registry, s.lifecycle.forkSessionAtomFn, { ...target, cwd: `/${MARKER}` });
      assert.deepStrictEqual(summarize(s.events), [{ name: 'session_forked', properties: { launch_target: CODEX } }]);
      assert.notInclude(JSON.stringify(summarize(s.events)), MARKER);
    }).pipe(Effect.scoped),
  );

  it.effect('materializing a draft captures session_created (and prompt_sent) without the draft or cwd', () =>
    Effect.gen(function* () {
      const recording = makeRecordingAnalytics();
      const registry = yield* freshRegistry;
      yield* installFakeAgent([]);
      const runtime = createHostRuntime(Layer.merge(mockHostLayer, recording.layer));
      const virtual = createVirtualSessionAtoms(runtime);
      const { submitComposerAtomFn } = createComposerAtoms(runtime);
      registry.mount(virtual.ensureVirtualSessionAtomFn);
      registry.mount(virtual.patchVirtualSessionAtomFn);
      registry.mount(virtual.setVirtualLaunchTargetAtomFn);
      registry.mount(submitComposerAtomFn);
      updateHarnessSnapshot(registry, CODEX, current => ({ ...current, phase: 'connecting' }));
      yield* runAtomFn(registry, virtual.ensureVirtualSessionAtomFn, { cwd: `/${MARKER}` });
      yield* runAtomFn(registry, virtual.setVirtualLaunchTargetAtomFn, CODEX);
      updateHarnessSnapshot(registry, CODEX, current => ({ ...current, phase: 'ready' }));
      yield* runAtomFn(registry, virtual.patchVirtualSessionAtomFn, { draft: MARKER });
      yield* runAtomFn(registry, submitComposerAtomFn, undefined);
      const summary = summarize(recording.events);
      assert.deepInclude(summary, { name: 'session_created', properties: { launch_target: CODEX } });
      assert.notInclude(JSON.stringify(summary), MARKER);
    }).pipe(Effect.scoped),
  );
});
