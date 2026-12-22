// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { act, cleanup, fireEvent } from '@testing-library/react';
import { Effect } from 'effect';
import { Profiler } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, vi } from 'vitest';

import { CODEX } from '../../atoms/fakeAgent.testing.ts';
import { makeHarnessEventFold } from '../../atoms/harnessEventFold.ts';
import { updateHarnessSnapshot } from '../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { initialSessionSnapshot } from '../../host/acpSessionBootstrap.ts';
import type { ChatItem } from '../../host/sessionUpdateReducer.ts';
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
vi.mock('./transcript/chatItems/ToolCallView.tsx', () => ({
  ToolCallView: ({ item }: { readonly item: { readonly title: string } }) => <li>{item.title}</li>,
}));

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('./useSessionChatSurface.tsx');
const { ChatTranscript } = await import('./transcript/ChatTranscript.tsx');

afterEach(cleanup);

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
    return { feed, transcriptText, view };
  });

/** Many top-level blocks, so a block-wise renderer has finished blocks to reuse. */
const BLOCKS = 40;
const longMarkdown = Array.from(
  { length: BLOCKS },
  (_, i) => `Paragraph ${String(i)} has **bold** words and \`code\`, long enough to matter.`,
).join('\n\n');

it.effect('streamed chunks render in order around a tool call and equal their concatenation', () =>
  Effect.gen(function* () {
    const { feed, transcriptText } = yield* setup();
    feed('s1', chunk('Hello '));
    feed('s1', chunk('wor'));
    feed('s1', chunk('ld'));
    feed('s1', { sessionUpdate: 'tool_call', status: 'pending', title: 'TOOLROW', toolCallId: 't1' });
    feed('s1', chunk('after-tool'));
    const text = transcriptText();
    assert.include(text, 'Hello world');
    assert.isBelow(text.indexOf('Hello world'), text.indexOf('TOOLROW'));
    assert.isBelow(text.indexOf('TOOLROW'), text.indexOf('after-tool'));
  }).pipe(Effect.scoped),
);

it.effect('identified chunks update their earlier message and thoughts stay apart from messages', () =>
  Effect.gen(function* () {
    const { feed, transcriptText } = yield* setup();
    feed('s1', chunk('first-', { messageId: 'm1' }));
    feed('s1', { content: { text: 'musing', type: 'text' }, sessionUpdate: 'agent_thought_chunk' });
    feed('s1', chunk('second', { messageId: 'm2' }));
    feed('s1', chunk('one', { messageId: 'm1' }));
    const text = transcriptText();
    assert.include(text, 'first-one');
    assert.include(text, 'second');
    assert.isBelow(text.indexOf('first-one'), text.indexOf('second'));
  }).pipe(Effect.scoped),
);

it.effect('a long streamed Markdown reply is parsed in proportion to its length, not its chunk count', () =>
  Effect.gen(function* () {
    const { feed, view } = yield* setup();
    parsed.length = 0;
    const size = 20;
    const chunks = Math.ceil(longMarkdown.length / size);
    for (let i = 0; i < chunks; i += 1) {
      feed('s1', chunk(longMarkdown.slice(i * size, (i + 1) * size), { messageId: 'long' }));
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

it.effect('chunks for a session that is not selected do not commit the selected transcript', () =>
  Effect.gen(function* () {
    const { feed } = yield* setup();
    for (let i = 0; i < 10; i += 1) {
      feed('s2', chunk(`warm${String(i)} `));
    }
    commits.clear();
    for (let i = 0; i < 50; i += 1) {
      feed('s2', chunk(`w${String(i)} `));
    }
    assert.strictEqual(commits.get('ChatTranscript') ?? 0, 0);
    // Positive control: the selected session's own chunk commits.
    feed('s1', chunk('own'));
    assert.isAtLeast(commits.get('ChatTranscript') ?? 0, 1);
  }).pipe(Effect.scoped),
);
