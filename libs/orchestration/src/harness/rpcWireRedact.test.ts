import { assert, describe, it } from '@effect/vitest';

import { REDACTED, redactRpcWireMessage } from './rpcWireRedact.ts';

describe('redactRpcWireMessage', () => {
  it('masks MCP server header and env values but keeps names and urls', () => {
    const redacted = redactRpcWireMessage({
      _tag: 'Request',
      payload: {
        cwd: '/w',
        mcpServers: [
          {
            headers: [{ name: 'Authorization', value: 'Bearer secret' }],
            name: 'hoa-hub',
            type: 'http',
            url: 'http://x',
          },
          { args: [], command: '/bin/x', env: [{ name: 'KEY', value: 'secret' }], name: 'stdio' },
        ],
      },
      tag: 'session/new',
    });
    assert.deepStrictEqual(redacted, {
      _tag: 'Request',
      payload: {
        cwd: '/w',
        mcpServers: [
          { headers: [{ name: 'Authorization', value: REDACTED }], name: 'hoa-hub', type: 'http', url: 'http://x' },
          { args: [], command: '/bin/x', env: [{ name: 'KEY', value: REDACTED }], name: 'stdio' },
        ],
      },
      tag: 'session/new',
    });
  });

  it('leaves messages without MCP servers alone', () => {
    const message = { _tag: 'Request', payload: { sessionId: 's' }, tag: 'session/prompt' };
    assert.strictEqual(redactRpcWireMessage(message), message);
  });

  it('masks system prompt text on new, load and resume, with or without mcpServers, keeping its shape', () => {
    for (const [tag, extra] of [
      ['session/new', { mcpServers: [] }],
      ['session/load', { mcpServers: [], sessionId: 's' }],
      ['session/resume', { sessionId: 's' }],
    ] as const) {
      const message = {
        _tag: 'Request',
        payload: {
          cwd: '/w',
          ...extra,
          systemPrompt: { content: [{ text: 'secret instructions', type: 'text' }], mode: 'append' },
        },
        tag,
      };
      const redacted = redactRpcWireMessage(message);
      assert.deepStrictEqual(redacted, {
        ...message,
        payload: {
          ...message.payload,
          systemPrompt: { content: [{ text: REDACTED, type: 'text' }], mode: 'append' },
        },
      });
      assert.notInclude(JSON.stringify(redacted), 'secret');
    }
  });
});
