import { assert, describe, it } from '@effect/vitest';
import { CreateElicitationFormRequest } from '@lib/effect-acp';
import { Schema } from 'effect';

import { elicitationFieldViews, initialElicitationValues } from './elicitationFormViews.ts';
import {
  autoAdvances,
  checkOther,
  clearQuestion,
  flagMessage,
  isFlagged,
  questionStatus,
  selectOption,
  setNoteText,
  setOtherText,
  toggleOption,
  uncheckOther,
} from './elicitationQuestionNav.ts';

const customAnswer = (questionId: string) => ({ _askUserQuestionCustomAnswer: { questionId } });

const views = elicitationFieldViews(
  Schema.decodeUnknownSync(CreateElicitationFormRequest)({
    message: 'Q',
    mode: 'form',
    requestedSchema: {
      properties: {
        q0: {
          oneOf: [
            { const: 'a', title: 'A' },
            { const: 'b', title: 'B' },
          ],
          type: 'string',
        },
        q0_custom: { _meta: customAnswer('q0'), title: 'Other', type: 'string' },
        q1: { items: { enum: ['x', 'y'], type: 'string' }, type: 'array' },
        q1_custom: { _meta: customAnswer('q1'), title: 'Other', type: 'string' },
        q2: { type: 'boolean' },
        q3: { maximum: 5, minimum: 1, type: 'integer' },
      },
      required: ['q0', 'q3'],
      type: 'object',
    },
    sessionId: 's',
  }),
);
const [single, multi, bool, int] = views;
const initial = initialElicitationValues(views);

describe('elicitationQuestionNav', () => {
  it('derives status per question', () => {
    assert.strictEqual(questionStatus(single, initial), 'invalid');
    assert.strictEqual(questionStatus(multi, initial), 'empty');
    assert.strictEqual(questionStatus(single, { ...initial, q0: 'a' }), 'answered');
    assert.strictEqual(questionStatus(int, { ...initial, q3: 9 }), 'invalid');
  });

  it('flags only after attention, or when a set value is bad', () => {
    assert.isFalse(isFlagged(single, initial, false));
    assert.isTrue(isFlagged(single, initial, true));
    assert.isFalse(isFlagged(multi, initial, true));
    assert.isTrue(isFlagged(int, { ...initial, q3: 9 }, false));
    assert.strictEqual(flagMessage(single, initial), 'Required');
    assert.strictEqual(flagMessage(int, { ...initial, q3: 9 }), 'At most 5');
  });

  it('auto-advances only after a plain single or boolean pick that is not last', () => {
    const picked = { ...initial, q0: 'a' };
    assert.isTrue(autoAdvances(single, picked, false));
    assert.isFalse(autoAdvances(single, picked, true));
    assert.isFalse(autoAdvances(single, initial, false));
    assert.isFalse(autoAdvances(single, { ...picked, q0_custom: 'x' }, false));
    assert.isFalse(autoAdvances(multi, { ...initial, q1: ['x'] }, false));
    assert.isFalse(autoAdvances(int, { ...initial, q3: 2 }, false));
    assert.isTrue(autoAdvances(bool, initial, false));
  });

  it('never auto-advances a single question that has a note', () => {
    const [noted] = elicitationFieldViews(
      Schema.decodeUnknownSync(CreateElicitationFormRequest)({
        message: 'Q',
        mode: 'form',
        requestedSchema: {
          properties: {
            q: { oneOf: [{ const: 'a', title: 'A' }], type: 'string' },
            q_note: { _meta: { codex: { questionId: 'q', role: 'user_note' } }, title: 'Note', type: 'string' },
          },
          type: 'object',
        },
        sessionId: 's',
      }),
    );
    assert.isFalse(autoAdvances(noted, { q: 'a' }, false));
  });

  it('select/toggle/other helpers', () => {
    const s = views.find(v => v.kind === 'single');
    const m = views.find(v => v.kind === 'multi');
    if (s?.kind !== 'single' || m?.kind !== 'multi' || !s.other || !m.other) throw new Error('fixture');
    const { other: so } = s;
    const { other: mo } = m;
    assert.strictEqual(selectOption(s, 'b', { ...initial, q0_custom: 'x' }).q0_custom, undefined);
    assert.strictEqual(selectOption(s, 'b', initial).q0, 'b');
    assert.deepStrictEqual(toggleOption(m, 'x', initial).q1, ['x']);
    const checked = checkOther(s, so, { ...initial, q0: 'a' });
    assert.strictEqual(checked.q0, undefined);
    assert.strictEqual(checked.q0_custom, '');
    assert.strictEqual(checkOther(m, mo, { ...initial, q1_custom: 'k' }).q1_custom, 'k');
    assert.strictEqual(uncheckOther(mo, { ...initial, q1_custom: 'k' }).q1_custom, undefined);
    const typed = setOtherText(s, so, 'hi', { ...initial, q0: 'a' });
    assert.strictEqual(typed.q0_custom, 'hi');
    assert.strictEqual(typed.q0, undefined);
    assert.deepStrictEqual(setOtherText(m, mo, 'hi', { ...initial, q1: ['x'] }).q1, ['x']);
  });
});

describe('clearQuestion', () => {
  it('drops the answer, its Other text and its note, and leaves other questions alone', () => {
    const cleared = clearQuestion(single, { ...initial, q0: 'a', q0_custom: 'x', q3: 2 });
    assert.isUndefined(cleared.q0);
    assert.isUndefined(cleared.q0_custom);
    assert.strictEqual(cleared.q3, 2);
  });

  it('resets a boolean to false, the only value it can hold unanswered', () => {
    assert.strictEqual(clearQuestion(bool, { ...initial, q2: true }).q2, false);
  });
});

describe('setNoteText', () => {
  const note = { name: 'n', placeholder: 'p' };
  it('sets, clears on empty, and leaves the selection alone', () => {
    assert.strictEqual(setNoteText(note, 'hi', { q0: 'a' }).n, 'hi');
    assert.strictEqual(setNoteText(note, 'hi', { q0: 'a' }).q0, 'a');
    assert.isUndefined(setNoteText(note, '', { n: 'hi' }).n);
  });
});
