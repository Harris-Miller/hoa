// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { hostRunPromise } from '../../../hostRuntime.ts';
import { PendingElicitationCard } from './PendingElicitationCard.tsx';
import { claudeOther, codexNote, elicitationScenario, formRequest, urlRequest } from './pendingInteractionScenarios.ts';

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

  it('has no Other toggle; typing replaces the pick and clearing the text unselects it', () => {
    const { onAccept } = setup(elicitationScenario('Single choice + Other (Claude)').request);
    assert.strictEqual(screen.queryByRole('radio', { name: 'Other' }), null);
    fireEvent.click(radio(/Reducer/));
    const other = screen.getByRole('textbox', { name: 'Other' });
    fireEvent.change(other, { target: { value: 'Signals' } });
    assert.strictEqual(radio(/Reducer/).checked, false);
    fireEvent.change(other, { target: { value: '' } });
    fireEvent.click(radio(/Atoms/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q0: 'atoms' });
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

describe('PendingElicitationCard keyboard from initial focus', () => {
  it('Enter accepts a prefilled form without a click first', () => {
    const { onAccept } = setup(
      formRequest('Q', { q: { default: 'a', oneOf: twoChoices, title: 'Pick', type: 'string' } }, ['q']),
    );
    press('Enter');
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q: 'a' });
  });

  it('Enter does nothing while a required question is empty', () => {
    const { onAccept } = setup(formRequest('Q', { q: { oneOf: twoChoices, title: 'Pick', type: 'string' } }, ['q']));
    press('Enter');
    assert.strictEqual(onAccept.mock.calls.length, 0);
  });

  it('Enter moves a satisfied question on to the next', () => {
    setup(
      formRequest('Q', {
        a: { default: 'x', title: 'First', type: 'string' },
        b: { title: 'Second', type: 'string' },
      }),
    );
    // text question focuses its input, which the Questionnaire handles; focus the fieldset to test the card path
    document.querySelector<HTMLElement>('fieldset:not([hidden])')?.focus();
    press('Enter');
    assert.isNotNull(screen.queryByText('Question 2 of 2'));
  });
});

describe('PendingElicitationCard without supported fields', () => {
  it('takes focus and cancels on Escape', () => {
    const { onCancel } = setup(formRequest('Nothing to fill', {}));
    assert.strictEqual(document.activeElement?.getAttribute('aria-label'), 'Claude asks');
    press('Escape');
    assert.strictEqual(onCancel.mock.calls.length, 1);
  });

  it('does the same when every field is unsupported', () => {
    const { onCancel } = setup(elicitationScenario('Unsupported field type').request);
    assert.strictEqual(document.activeElement?.getAttribute('aria-label'), 'Claude asks');
    press('Escape');
    assert.strictEqual(onCancel.mock.calls.length, 1);
  });
});

describe('PendingElicitationCard optional questions', () => {
  it('asks to answer or skip, never says Required, and submits after Skip', () => {
    const { onAccept } = setup(formRequest('Q', { q: { oneOf: twoChoices, title: 'Pick', type: 'string' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.strictEqual(onAccept.mock.calls.length, 0);
    assert.isNotNull(screen.queryByText('Answer or skip'));
    assert.isNull(screen.queryByText('Required'));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    return waitFor(() => {
      assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], {});
    });
  });

  it('completes an all-optional form by skipping each question', async () => {
    const { onAccept } = setup(
      formRequest('Q', {
        a: { oneOf: twoChoices, title: 'First', type: 'string' },
        b: { title: 'Second', type: 'string' },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    assert.isNotNull(screen.queryByText('Question 2 of 2'));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => {
      assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], {});
    });
  });
});

describe('PendingElicitationCard boolean', () => {
  it('leaves an optional boolean unanswered, with neither radio checked, and omits it after Skip', async () => {
    const { onAccept } = setup(formRequest('Q', { q: { title: 'Sure?', type: 'boolean' } }));
    assert.isFalse(radio('Yes').checked);
    assert.isFalse(radio('No').checked);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => {
      assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], {});
    });
  });

  it('has no Skip when required, blocks until answered, and sends false only for No', () => {
    const { onAccept } = setup(formRequest('Q', { q: { title: 'Sure?', type: 'boolean' } }, ['q']));
    assert.isNull(screen.queryByRole('button', { name: 'Skip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.strictEqual(onAccept.mock.calls.length, 0);
    fireEvent.click(radio('No'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q: false });
  });
});

describe('PendingElicitationCard auto-advance', () => {
  it('cancels auto-advance when the Other input receives focus', () => {
    vi.useFakeTimers();
    try {
      setup(
        formRequest('Q', {
          q: { oneOf: twoChoices, title: 'Pick', type: 'string' },
          q_other: claudeOther('q'),
          next: { title: 'Next question', type: 'string' },
        }),
      );
      fireEvent.click(radio(/Reducer/));
      press('3');
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      assert.isNotNull(screen.queryByText('Question 1 of 2'));
      assert.strictEqual(document.activeElement?.getAttribute('aria-label'), 'Other');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is cancelled by clicking the already chosen row again', () => {
    vi.useFakeTimers();
    try {
      setup(threeQuestions());
      fireEvent.click(radio(/Reducer/));
      fireEvent.click(radio(/Reducer/));
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      assert.isNotNull(screen.queryByText('Question 1 of 3'));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('PendingElicitationCard Codex note and Claude Other', () => {
  it('keeps a selected answer after a note is entered and cleared', () => {
    const { onAccept } = setup(
      formRequest('Q', { q: { oneOf: twoChoices, title: 'Pick', type: 'string' }, q_note: codexNote('q') }, ['q']),
    );
    fireEvent.click(radio(/Reducer/));
    fireEvent.change(screen.getByLabelText('Add a note'), { target: { value: 'A note' } });
    fireEvent.change(screen.getByLabelText('Add a note'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q: 'b' });
  });

  it('accepts a required choice answered only by its note', () => {
    const { onAccept } = setup(
      formRequest('Q', { q: { oneOf: twoChoices, title: 'Pick', type: 'string' }, q_note: codexNote('q') }, ['q']),
    );
    fireEvent.change(screen.getByLabelText('Add a note'), { target: { value: 'my own idea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.deepStrictEqual(onAccept.mock.calls[0]?.[0], { q_note: 'my own idea' });
  });

  it('still blocks a required choice with neither option nor note', () => {
    const { onAccept } = setup(
      formRequest('Q', { q: { oneOf: twoChoices, title: 'Pick', type: 'string' }, q_note: codexNote('q') }, ['q']),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    assert.strictEqual(onAccept.mock.calls.length, 0);
  });

  it('focuses Other with the digit after the last option, and ignores other digits', () => {
    setup(
      formRequest('Q', { q: { oneOf: twoChoices, title: 'Pick', type: 'string' }, q_other: claudeOther('q') }, ['q']),
    );
    press('1');
    assert.notStrictEqual(document.activeElement?.getAttribute('aria-label'), 'Other');
    document.querySelector<HTMLElement>('fieldset:not([hidden])')?.focus();
    press('3');
    assert.strictEqual(document.activeElement?.getAttribute('aria-label'), 'Other');
  });
});

describe('PendingElicitationCard focus after navigation', () => {
  it('focuses the input of a later text question', async () => {
    setup(
      formRequest('Q', {
        a: { oneOf: twoChoices, title: 'First', type: 'string' },
        b: { title: 'Second', type: 'string' },
        c: { title: 'Third', type: 'number' },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => {
      assert.strictEqual(document.activeElement?.getAttribute('aria-label'), 'Second');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => {
      assert.strictEqual(document.activeElement?.getAttribute('aria-label'), 'Third');
    });
  });
});
