// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { makeAcpError } from '@lib/effect-acp';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { discardBufferedChunks } from '@lib/orchestration/harness/harnessChunkBuffer';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import {
  appendRequestError,
  appendSteeredMessage,
  endPromptTurn,
  requestPromptCancel,
} from '@lib/orchestration/harness/harnessStateTransitions';
import type { ChatItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import { act, cleanup, fireEvent } from '@testing-library/react';
import { Effect } from 'effect';
import { Profiler } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, vi } from 'vitest';

import { CODEX } from '../../atoms/fakeAgent.testing.ts';
import { makeHarnessEventFold } from '../../atoms/harnessEventFold.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { renderInSessionChatSurface } from './sessionChatSurface.testing.tsx';

/** Characters handed to the Markdown parser, one entry per parse: the render budget's counting spy. */
const parsed: string[] = [];
vi.mock('react-markdown', async importOriginal => {
  const actual = await importOriginal<typeof import('react-markdown')>();
  return {
    ...actual,
    default: (props: ComponentProps<typeof actual.default>) => {
      parsed.push(typeof props.children === 'string' ? props.children : '');
      return actual.default(props);
    },
  };
});
const rowRenders: string[] = [];
vi.mock('./transcript/chatItems/AgentMessageView.tsx', async importOriginal => {
  const actual = await importOriginal<typeof import('./transcript/chatItems/AgentMessageView.tsx')>();
  return {
    AgentMessageView: (props: ComponentProps<typeof actual.AgentMessageView>) => {
      rowRenders.push(props.text);
      return <actual.AgentMessageView {...props} />;
    },
  };
});
vi.mock('./transcript/chatItems/ToolCallView.tsx', () => ({
  ToolCallView: ({ item }: { readonly item: { readonly title: string } }) => <li>{item.title}</li>,
}));

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('./SessionChatSurfaceProvider.tsx');
const { ChatTranscript } = await import('./transcript/ChatTranscript.tsx');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Longer than the streaming window: every buffered chunk has been published. */
const WINDOW_MS = 200;

const commits = new Map<string, number>();
const Counted = ({ children, id }: { readonly children: ReactNode; readonly id: string }) => (
  <Profiler
    id={id}
    onRender={() => {
      commits.set(id, (commits.get(id) ?? 0) + 1);
    }}
  >
    {children}
  </Profiler>
);

const chunk = (text: string, extra: Record<string, unknown> = {}) => ({
  content: { text, type: 'text' },
  sessionUpdate: 'agent_message_chunk',
  ...extra,
});

/** The rendered transcript, harness-fed exactly as the live connection feeds it: through the Harness event fold. */
const setup = (items: readonly ChatItem[] = [{ id: 'u1', kind: 'user_message', text: 'go' }]) =>
  Effect.gen(function* () {
    const { registry, view } = yield* renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <Counted id="ChatTranscript">
          <ChatTranscript />
        </Counted>
      </SessionChatSurfaceProvider>,
      {
        session: {
          transcript: {
            items,
            cursors: new Map(),
            messageIndices: new Map(
              items.flatMap((item, index) => (item.kind === 'agent_message' ? [[item.id, index] as const] : [])),
            ),
            toolCallIndices: new Map(),
          },
        },
      },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        registry.dispose();
      }),
    );
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      sessions: { ...current.sessions, s2: initialSessionSnapshot('s2', 'active') },
    }));
    const fold = makeHarnessEventFold({
      launchTarget: CODEX,
      registry,
      runFork: () => undefined,
      setModelPickerPrefs: () => undefined,
    });
    const feed = (sessionId: string, update: unknown) => {
      act(() => {
        fold.onSessionUpdate(sessionId, update);
      });
    };
    /** Let `ms` of (fake) time pass, running any timer that comes due inside React's act. */
    const elapse = (ms: number) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    const write = (transition: Parameters<typeof updateHarnessSnapshot>[2]) => {
      act(() => {
        updateHarnessSnapshot(registry, CODEX, transition);
      });
    };
    const scroll = () => view.container.querySelector('[data-testid=chat-transcript-scroll]');
    /** Open every collapsed Work region / segment, so settled rows are in the DOM. */
    const expandAll = () => {
      for (let pass = 0; pass < 5; pass += 1) {
        const closed = [...(scroll()?.querySelectorAll('button[aria-expanded=false]') ?? [])];
        if (closed.length === 0) return;
        for (const button of closed) {
          fireEvent.click(button);
        }
      }
    };
    const transcriptText = () => {
      expandAll();
      return scroll()?.textContent ?? '';
    };
    return { elapse, feed, fold, registry, transcriptText, view, write };
  });

/** Many top-level blocks, so a block-wise renderer has finished blocks to reuse. */
const BLOCKS = 40;
const longMarkdown = Array.from(
  { length: BLOCKS },
  (_, i) => `Paragraph ${String(i)} has **bold** words and \`code\`, long enough to matter.`,
).join('\n\n');

it.effect('streamed chunks render in order around a tool call and equal their concatenation', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { elapse, feed, transcriptText } = yield* setup();
    feed('s1', chunk('Hello '));
    feed('s1', chunk('wor'));
    feed('s1', chunk('ld'));
    feed('s1', { sessionUpdate: 'tool_call', status: 'pending', title: 'TOOLROW', toolCallId: 't1' });
    feed('s1', chunk('after-tool'));
    elapse(WINDOW_MS);
    const text = transcriptText();
    assert.include(text, 'Hello world');
    assert.isBelow(text.indexOf('Hello world'), text.indexOf('TOOLROW'));
    assert.isBelow(text.indexOf('TOOLROW'), text.indexOf('after-tool'));
  }).pipe(Effect.scoped),
);

it.effect('identified chunks update their earlier message and thoughts stay apart from messages', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { elapse, feed, transcriptText } = yield* setup();
    feed('s1', chunk('first-', { messageId: 'm1' }));
    feed('s1', { content: { text: 'musing', type: 'text' }, sessionUpdate: 'agent_thought_chunk' });
    feed('s1', chunk('second', { messageId: 'm2' }));
    feed('s1', chunk('one', { messageId: 'm1' }));
    elapse(WINDOW_MS);
    const text = transcriptText();
    assert.include(text, 'first-one');
    assert.include(text, 'second');
    assert.isBelow(text.indexOf('first-one'), text.indexOf('second'));
  }).pipe(Effect.scoped),
);

it.effect('a long streamed Markdown reply is parsed in proportion to its length, not its chunk count', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { elapse, feed, view } = yield* setup();
    parsed.length = 0;
    const size = 20;
    const chunks = Math.ceil(longMarkdown.length / size);
    for (let i = 0; i < chunks; i += 1) {
      feed('s1', chunk(longMarkdown.slice(i * size, (i + 1) * size), { messageId: 'long' }));
      // One window per chunk: the slowest stream, where every chunk is its own commit.
      elapse(WINDOW_MS);
    }
    // Final content: every block rendered once, in order.
    const paragraphs = [...view.container.querySelectorAll('p')].map(p => p.textContent);
    assert.strictEqual(paragraphs.length, BLOCKS);
    assert.isTrue(paragraphs.every((p, i) => p?.startsWith(`Paragraph ${String(i)} `)));
    // Render budget: a re-parse of the whole message per chunk would hand the parser ~chunks/2 times the final text.
    const parsedChars = parsed.reduce((sum, p) => sum + p.length, 0);
    assert.isAtMost(parsedChars, 3 * longMarkdown.length);
  }).pipe(Effect.scoped),
);

it.effect('settled rows do not render while the last message streams', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const items: ChatItem[] = Array.from({ length: 100 }, (_, i) => [
      { id: `u${String(i)}`, kind: 'user_message' as const, text: `question ${String(i)}` },
      { id: `a${String(i)}`, kind: 'agent_message' as const, text: `answer ${String(i)}` },
    ]).flat();
    const { elapse, feed } = yield* setup(items);
    feed('s1', chunk('x', { messageId: 'live' }));
    elapse(WINDOW_MS);
    rowRenders.length = 0;
    for (let i = 0; i < 200; i += 1) {
      feed('s1', chunk('x', { messageId: 'live' }));
      elapse(WINDOW_MS);
    }
    assert.isAbove(rowRenders.length, 0);
    assert.deepStrictEqual([...new Set(rowRenders.filter(text => !/^answer 99x+$/u.test(text)))], []);
  }).pipe(Effect.scoped),
);

it.effect('chunks for a session that is not selected do not commit the selected transcript', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { elapse, feed } = yield* setup();
    for (let i = 0; i < 10; i += 1) {
      feed('s2', chunk(`warm${String(i)} `));
      elapse(WINDOW_MS);
    }
    commits.clear();
    for (let i = 0; i < 50; i += 1) {
      feed('s2', chunk(`w${String(i)} `));
      elapse(WINDOW_MS);
    }
    assert.strictEqual(commits.get('ChatTranscript') ?? 0, 0);
    // Positive control: the selected session's own chunk commits.
    feed('s1', chunk('own'));
    elapse(WINDOW_MS);
    assert.isAtLeast(commits.get('ChatTranscript') ?? 0, 1);
  }).pipe(Effect.scoped),
);

it.effect('chunks arriving within a window commit once, and an idle agent still publishes its text', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { elapse, feed, transcriptText } = yield* setup();
    commits.clear();
    for (let i = 0; i < 10; i += 1) {
      feed('s1', chunk(`w${String(i)} `));
    }
    assert.strictEqual(commits.get('ChatTranscript') ?? 0, 0);
    // Nothing else happens (the agent goes quiet): the window alone publishes everything, in one commit.
    elapse(WINDOW_MS);
    assert.strictEqual(commits.get('ChatTranscript') ?? 0, 1);
    assert.include(transcriptText(), 'w0 w1 w2 w3 w4 w5 w6 w7 w8 w9');
  }).pipe(Effect.scoped),
);

it.effect('every lifecycle barrier publishes the buffered text first, in order, exactly once', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { elapse, feed, fold, registry, transcriptText, write } = yield* setup();
    const text = () => transcriptText();
    const countOf = (needle: string) => text().split(needle).length - 1;

    // A tool call (any non-chunk update).
    feed('s1', chunk('before-tool '));
    feed('s1', { sessionUpdate: 'tool_call', status: 'pending', title: 'TOOL', toolCallId: 't1' });
    assert.isBelow(text().indexOf('before-tool'), text().indexOf('TOOL'));

    // A permission request.
    feed('s1', chunk('before-permission '));
    act(() => {
      fold.onPermissionRequest(
        's1',
        {
          options: [{ kind: 'allow_once', name: 'Allow', optionId: 'a' }],
          sessionId: 's1',
          toolCall: { title: 'PERM', toolCallId: 't2' },
        } as never,
        () => undefined,
      );
    });
    assert.isBelow(text().indexOf('before-permission'), text().indexOf('PERM'));

    // An elicitation request.
    feed('s1', chunk('before-elicitation '));
    act(() => {
      fold.onElicitationCreate(
        's1',
        { message: 'ELICIT', mode: 'form', requestedSchema: { properties: {}, type: 'object' } },
        () => undefined,
      );
    });
    assert.include(text(), 'before-elicitation');

    // Steering into the turn.
    feed('s1', chunk('before-steer '));
    write(current => appendSteeredMessage(current, 's1', 'STEERED', []));
    assert.isBelow(text().indexOf('before-steer'), text().indexOf('STEERED'));

    // The Prompt turn ending with a Request error.
    feed('s1', chunk('before-error '));
    write(current =>
      appendRequestError(current, 's1', { error: makeAcpError(-32603, 'REQERR'), method: 'session/prompt' }),
    );
    assert.isBelow(text().indexOf('before-error'), text().indexOf('REQERR'));

    // Connection lost.
    feed('s1', chunk('before-lost '));
    act(() => {
      fold.onConnectionLost();
    });
    assert.include(text(), 'before-lost');

    // Nothing was published twice, and a later window publishes nothing more.
    elapse(WINDOW_MS);
    for (const marker of [
      'before-tool',
      'before-permission',
      'before-elicitation',
      'before-steer',
      'before-error',
      'before-lost',
    ]) {
      assert.strictEqual(countOf(marker), 1, marker);
    }
    assert.isDefined(registry);
  }).pipe(Effect.scoped),
);

it.effect(
  'each barrier publishes exactly the text before it, once, in order: transcript items equal the arrival sequence',
  () =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      const { feed, fold, registry, write } = yield* setup();
      /** The session's transcript as a sequence of `kind:text` entries (tool calls by id), straight from the snapshot. */
      const sequence = () =>
        (registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1?.transcript.items ?? [])
          .filter(item => item.kind !== 'user_message')
          .map(item => {
            switch (item.kind) {
              case 'agent_message':
                return `msg:${item.text}`;
              case 'tool_call':
                return `tool:${item.toolCallId}`;
              default:
                return item.kind;
            }
          });
      const expected: string[] = [];

      feed('s1', chunk('A '));
      feed('s1', chunk('B'));
      feed('s1', { sessionUpdate: 'tool_call', status: 'pending', title: 'T', toolCallId: 't1' });
      expected.push('msg:A B', 'tool:t1');
      assert.deepStrictEqual(sequence(), expected);

      // Permission request: the text before it is published; it adds no transcript row, so later chunks join `msg:C`.
      feed('s1', chunk('C'));
      act(() => {
        fold.onPermissionRequest(
          's1',
          {
            options: [{ kind: 'allow_once', name: 'Allow', optionId: 'a' }],
            sessionId: 's1',
            toolCall: { title: 'PERM', toolCallId: 't2' },
          } as never,
          () => undefined,
        );
      });
      expected.push('msg:C');
      assert.deepStrictEqual(sequence(), expected);

      // Elicitation request.
      feed('s1', chunk('D'));
      act(() => {
        fold.onElicitationCreate(
          's1',
          { message: 'ELICIT', mode: 'form', requestedSchema: { properties: {}, type: 'object' } },
          () => undefined,
        );
      });
      expected[expected.length - 1] = 'msg:CD';
      assert.deepStrictEqual(sequence(), expected);

      // Prompt turn end.
      feed('s1', chunk('E'));
      write(current => endPromptTurn(current, 's1', 'u1', 1));
      expected[expected.length - 1] = 'msg:CDE';
      assert.deepStrictEqual(sequence(), expected);

      // Prompt turn cancel.
      feed('s1', chunk('F'));
      write(current => requestPromptCancel(current, 's1', { elicitations: [], permissions: [] }));
      expected[expected.length - 1] = 'msg:CDEF';
      assert.deepStrictEqual(sequence(), expected);

      // Connection lost.
      feed('s1', chunk('G'));
      act(() => {
        fold.onConnectionLost();
      });
      expected[expected.length - 1] = 'msg:CDEFG';
      assert.deepStrictEqual(sequence(), expected);

      // Barriers that add no row leave the trailing message open, so anonymous chunks keep joining it; no window
      // republishes or duplicates anything.
      vi.advanceTimersByTime(WINDOW_MS);
      assert.deepStrictEqual(sequence(), expected);
    }).pipe(Effect.scoped),
);

it.effect(
  'anonymous chunks join the trailing message across a window, identified chunks reach an earlier message',
  () =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      const { elapse, feed, transcriptText } = yield* setup();
      feed('s1', chunk('one-'));
      elapse(WINDOW_MS);
      feed('s1', chunk('two'));
      elapse(WINDOW_MS);
      assert.include(transcriptText(), 'one-two');

      feed('s1', { sessionUpdate: 'tool_call', status: 'pending', title: 'TOOL0', toolCallId: 't0' });
      feed('s1', chunk('A1 ', { messageId: 'a' }));
      feed('s1', { sessionUpdate: 'tool_call', status: 'pending', title: 'TOOL', toolCallId: 't1' });
      feed('s1', chunk('B1 ', { messageId: 'b' }));
      elapse(WINDOW_MS);
      feed('s1', chunk('A2', { messageId: 'a' }));
      elapse(WINDOW_MS);
      const text = transcriptText();
      assert.include(text, 'A1 A2');
      assert.isBelow(text.indexOf('A1 A2'), text.indexOf('B1'));
    }).pipe(Effect.scoped),
);

it.effect(
  'buffered chunks of several sessions publish in arrival order, and background sessions never commit the transcript',
  () =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      const { elapse, feed, registry } = yield* setup();
      feed('s2', chunk('s2-a '));
      feed('s1', chunk('s1-a '));
      feed('s2', chunk('s2-b'));
      commits.clear();
      elapse(WINDOW_MS);
      const { sessions } = registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.deepStrictEqual(
        ['s1', 's2'].map(id =>
          sessions[id]?.transcript.items.filter(item => item.kind === 'agent_message').map(item => item.text),
        ),
        [['s1-a '], ['s2-a s2-b']],
      );
      // Only the selected session's own text changed the selected transcript: one commit, not three.
      assert.strictEqual(commits.get('ChatTranscript') ?? 0, 1);
      for (let i = 0; i < 20; i += 1) {
        feed('s2', chunk(`bg${String(i)} `));
        elapse(WINDOW_MS);
      }
      assert.strictEqual(commits.get('ChatTranscript') ?? 0, 1);
    }).pipe(Effect.scoped),
);

it.effect('a buffered chunk the teardown discards is never published later', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { elapse, feed, registry, transcriptText } = yield* setup();
    feed('s1', chunk('lost'));
    discardBufferedChunks(registry, CODEX);
    elapse(WINDOW_MS);
    assert.notInclude(transcriptText(), 'lost');
    // A fresh chunk after the discard buffers and publishes normally.
    feed('s1', chunk('kept'));
    elapse(WINDOW_MS);
    assert.include(transcriptText(), 'kept');
  }).pipe(Effect.scoped),
);

it.effect('chunks that carry more than text are applied immediately and in order', () =>
  Effect.gen(function* () {
    vi.useFakeTimers();
    const { feed, transcriptText } = yield* setup();
    feed('s1', chunk('plain '));
    feed('s1', { content: { text: 'with-meta', type: 'text' }, sessionUpdate: 'agent_message_chunk', _meta: { x: 1 } });
    const text = transcriptText();
    assert.include(text, 'plain with-meta');
  }).pipe(Effect.scoped),
);
