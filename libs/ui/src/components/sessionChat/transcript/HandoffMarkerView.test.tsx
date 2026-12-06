// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { emptySessionTranscript, reduceSessionUpdate } from '../../../host/sessionUpdateReducer.ts';
import { theme } from '../../../theme/themes.ts';
import { groupChatItems } from './workRegion/groupChatItems.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { HandoffMarkerView } = await import('./HandoffMarkerView.tsx');

afterEach(cleanup);

describe('HandoffMarkerView', () => {
  it('is collapsed until expanded, then shows the document', () => {
    render(
      <ThemeProvider theme={theme}>
        <HandoffMarkerView marker={{ document: 'the plan', id: 'handoff:h', kind: 'handoff_marker' }} />
      </ThemeProvider>,
    );
    assert.isNull(screen.queryByText('the plan'));
    const toggle = screen.getByRole('button', { name: 'Handed off' });
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
    fireEvent.click(toggle);
    assert.isNotNull(screen.getByText('the plan'));
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');
  });
});

describe('a session/load replay of a Handoff turn', () => {
  const replay = (updates: readonly Record<string, unknown>[]) =>
    updates.reduce(reduceSessionUpdate, emptySessionTranscript());
  const prompt = { content: { text: 'hand off', type: 'text' }, messageId: 'm1', sessionUpdate: 'user_message_chunk' };
  const call = {
    rawInput: { currentState: 's', goal: 'the plan', nextSteps: 'n' },
    sessionUpdate: 'tool_call',
    status: 'pending',
    title: 'mcp__hoa_hub__submit_handoff',
    toolCallId: 'h1',
  };
  const done = {
    content: [{ content: { text: 'Handoff document received.', type: 'text' }, type: 'content' }],
    sessionUpdate: 'tool_call_update',
    status: 'completed',
    toolCallId: 'h1',
  };

  it('restores the marker, leaving the replayed transcript untouched', () => {
    const { items } = replay([prompt, call, done]);
    const before = JSON.stringify(items);
    const grouped = groupChatItems(items);
    assert.deepStrictEqual(
      grouped.map(item => item.kind),
      ['handoff_marker'],
    );
    assert.strictEqual(JSON.stringify(items), before);
  });

  it('renders the original turn when the replay lacks the document or the accepted result', () => {
    for (const updates of [
      [prompt, { ...call, rawInput: undefined }, done],
      [prompt, call],
    ]) {
      const kinds = groupChatItems(replay(updates).items).map(item => item.kind);
      assert.notInclude(kinds, 'handoff_marker');
      assert.include(kinds, 'user_message');
    }
  });
});
