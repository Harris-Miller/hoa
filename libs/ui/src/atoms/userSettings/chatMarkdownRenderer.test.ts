import { assert, describe, it } from '@effect/vitest';

import { chatMarkdownRendererMode } from './userSettingsDocument.atoms.ts';

describe('chatMarkdownRendererMode', () => {
  it('defaults to the default renderer when unset', () => {
    assert.strictEqual(chatMarkdownRendererMode({}), 'default');
  });

  it('reflects tanstack and an explicit default', () => {
    assert.strictEqual(chatMarkdownRendererMode({ chatMarkdownRenderer: 'tanstack' }), 'tanstack');
    assert.strictEqual(chatMarkdownRendererMode({ chatMarkdownRenderer: 'default' }), 'default');
  });
});
