// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { cleanup, render } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';

const split = vi.hoisted(() => ({ calls: 0 }));

vi.mock('./streamingBlocks.ts', async importOriginal => {
  const original = await importOriginal<typeof import('./streamingBlocks.ts')>();
  return {
    ...original,
    splitMarkdownBlocks: (...args: Parameters<typeof original.splitMarkdownBlocks>) => {
      split.calls += 1;
      return original.splitMarkdownBlocks(...args);
    },
  };
});

bindHostRuntime(createHostRuntime(mockHostLayer));
const { ChatMarkdown } = await import('./ChatMarkdown.tsx');

afterEach(() => {
  cleanup();
  split.calls = 0;
});

const registry = AtomRegistry.make();
const view = (text: string) => (
  <RegistryContext.Provider value={registry}>
    <ChatMarkdown text={text} />
  </RegistryContext.Provider>
);

it('text that never changes after mount is not split (one parse, not two)', () => {
  const text = '# Title\n\nparagraph\n\n- a\n- b\n\n```ts\nconst a = 1;\n```\n';
  const { rerender } = render(view(text));
  rerender(view(text));
  assert.strictEqual(split.calls, 0);
});

it('text that grows after mount is split', () => {
  const { rerender } = render(view('# Title\n\npara'));
  rerender(view('# Title\n\npara graph\n\nnext'));
  assert.isAbove(split.calls, 0);
});
