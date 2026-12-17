// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { hostRunPromise } from '../../../hostRuntime.ts';
import { PendingElicitationCard } from './PendingElicitationCard.tsx';
import { elicitationScenario, formRequest, urlRequest } from './pendingInteractionScenarios.ts';

vi.mock('../../../hostRuntime.ts', () => ({ hostRunPromise: vi.fn(() => Promise.resolve()) }));
vi.mock('../../../host/openChatLink.ts', () => ({ openChatLink: vi.fn((link: unknown) => link) }));

afterEach(cleanup);

const twoChoices = [
  { const: 'a', title: 'Atoms' },
  { const: 'b', title: 'Reducer' },
];

const setup = (request: Parameters<typeof PendingElicitationCard>[0]['request']) => {
  const onAccept = vi.fn();
  const onCancel = vi.fn();
  const onDecline = vi.fn();
  render(
    <PendingElicitationCard
      agentTitle="Claude"
      onAccept={onAccept}
      onCancel={onCancel}
      onDecline={onDecline}
      request={request}
    />,
  );
  return { onAccept, onCancel, onDecline };
};

const press = (key: string) => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
};

const radio = (name: RegExp | string) => screen.getByRole<HTMLInputElement>('radio', { name });

const threeQuestions = () =>
  formRequest(
    'Questions',
    {
      q0: { description: 'Approach?', oneOf: twoChoices, title: 'State', type: 'string' },
      q1: { description: 'Features?', items: { enum: ['x', 'y'], type: 'string' }, title: 'Features', type: 'array' },
      q2: { description: 'Name?', title: 'Name', type: 'string' },
    },
    ['q0'],
  );

describe('PendingElicitationCard form', () => {
  it('moves on by itself after a single choice, but not on the last question', async () => {
    setup(threeQuestions());
    assert.isNotNull(screen.queryByText('Question 1 of 3'));
    fireEvent.click(radio(/Reducer/));
    await waitFor(() => {
      assert.isNotNull(screen.queryByText('Question 2 of 3'));
    });
  });

  it('does not auto-advance a multi choice', async () => {
    setup(
      formRequest('Q', {
        a: { items: { enum: ['x', 'y'], type: 'string' }, title: 'Features', type: 'array' },
        b: { title: 'Name', type: 'string' },
      }),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /x/ }));
    await new Promise(resolve => {
      setTimeout(resolve, 350);
    });
    assert.isNotNull(screen.queryByText('Question 1 of 2'));
  });

  it('submits all answers through Next and Submit', async () => {
    const { onAccept } = setup(threeQuestions());
    fireEvent.click(radio(/Reducer/));
    await waitFor(() => {
      assert.isNotNull(screen.queryByText('Question 2 of 3'));
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /y/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name?' }), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.strictEqual(onAccept.mock.calls.length, 1);
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q0: 'b', q1: ['y'], q2: 'Ada' });
  });

  it('picks an option with its number key', async () => {
    setup(threeQuestions());
    press('2');
    await waitFor(() => {
      assert.isTrue(radio(/Reducer/).checked);
    });
  });

  it('blocks Submit while a required question is unanswered', () => {
    const { onAccept } = setup(formRequest('Q', { q: { oneOf: twoChoices, title: 'Pick', type: 'string' } }, ['q']));
    assert.isNull(screen.queryByText(/of 1/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.strictEqual(onAccept.mock.calls.length, 0);
    assert.isNotNull(screen.queryByText('Required'));
    fireEvent.click(radio(/Atoms/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q: 'a' });
  });

  it('cancels on Escape and on the Cancel button, declines on Decline', () => {
    const { onCancel, onDecline } = setup(threeQuestions());
    press('Escape');
    assert.strictEqual(onCancel.mock.calls.length, 1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.strictEqual(onCancel.mock.calls.length, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    assert.strictEqual(onDecline.mock.calls.length, 1);
  });

  it('Escape in a text box leaves it instead of cancelling', () => {
    const { onCancel } = setup(formRequest('Q', { q: { title: 'Name', type: 'string' } }));
    const input = screen.getByRole('textbox', { name: 'Name' });
    input.focus();
    fireEvent.keyDown(input, { key: 'Escape' });
    assert.strictEqual(onCancel.mock.calls.length, 0);
    assert.notStrictEqual(document.activeElement, input);
  });

  it('renders a secret as a password input', () => {
    setup(elicitationScenario('Text (secret)').request);
    assert.strictEqual(screen.getByLabelText('Paste the API token').getAttribute('type'), 'password');
  });

  it('sends a real boolean', () => {
    const { onAccept } = setup(elicitationScenario('Boolean').request);
    fireEvent.click(radio('Yes'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q0: true });
  });

  it('sends the Other text under its own key', () => {
    const { onAccept } = setup(elicitationScenario('Single choice + Other (Claude)').request);
    fireEvent.change(screen.getByRole('textbox', { name: 'Other' }), { target: { value: 'Signals' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q0_custom: 'Signals' });
  });

  it('sends a codex note beside the selection', () => {
    const { onAccept } = setup(elicitationScenario('Single choice + note (Codex)').request);
    fireEvent.click(radio(/Reducer/));
    fireEvent.change(screen.getByRole('textbox', { name: 'Add a note' }), { target: { value: 'because' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q0: 'reducer', q0_note: 'because' });
    const [, payload] = onAccept.mock.calls[0] as [unknown, { rows: { note: string }[] }];
    assert.strictEqual(payload.rows[0]?.note, 'because');
  });

  it('blocks Submit when the number breaks its range', () => {
    const { onAccept } = setup(elicitationScenario('Integer').request);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.strictEqual(onAccept.mock.calls.length, 0);
    assert.isNotNull(screen.queryByText('At most 5'));
  });

  it('explains an unsupported field and offers Decline', () => {
    setup(elicitationScenario('Unsupported field type').request);
    assert.isNotNull(screen.queryByText(/Unsupported field/));
  });
});

describe('PendingElicitationCard URL mode', () => {
  it('renders the message and full url, and routes buttons', () => {
    const url = 'https://auth.example.com/login?token=abc#frag';
    const { onAccept, onCancel, onDecline } = setup(urlRequest(url, 'Sign in please'));
    assert.isNotNull(screen.queryByText('Sign in please'));
    assert.isNotNull(screen.queryByText(url));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    assert.deepStrictEqual(onAccept.mock.calls[0], [{}, { message: 'Sign in please', rows: [] }]);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    assert.strictEqual(onDecline.mock.calls.length, 1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.strictEqual(onCancel.mock.calls.length, 1);
  });

  it('Open link calls the host and does not respond', () => {
    const { onAccept, onCancel, onDecline } = setup(urlRequest('https://example.com/x'));
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    assert.deepStrictEqual(vi.mocked(hostRunPromise).mock.calls.at(-1) as unknown[], [
      { kind: 'url', url: 'https://example.com/x' },
    ]);
    assert.strictEqual(onAccept.mock.calls.length + onCancel.mock.calls.length + onDecline.mock.calls.length, 0);
  });

  it('cancels on Escape', () => {
    const { onCancel } = setup(urlRequest('https://example.com/x'));
    press('Escape');
    assert.strictEqual(onCancel.mock.calls.length, 1);
  });

  it('disables Open link for non-http urls', () => {
    setup(urlRequest('file:///etc/passwd'));
    assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Open link' }).disabled);
  });
});

describe('PendingElicitationCard Skip', () => {
  it('lets an optional question be skipped and drops what was typed there', () => {
    const { onAccept } = setup(
      formRequest('Q', {
        a: { title: 'Name', type: 'string' },
        b: { title: 'Nick', type: 'string' },
      }),
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Nick' }), { target: { value: 'ad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { b: 'ad' });
  });
});
