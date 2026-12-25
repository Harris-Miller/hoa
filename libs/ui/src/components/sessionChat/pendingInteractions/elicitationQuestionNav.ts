import {
  canAcceptElicitation,
  elicitationFieldError,
  elicitationSummaryRows,
} from '@lib/orchestration/harness/elicitationFormViews';
import type {
  ElicitationFieldView,
  ElicitationNote,
  ElicitationOther,
  ElicitationValues,
} from '@lib/orchestration/harness/elicitationFormViews';

export type QuestionStatus = 'answered' | 'empty' | 'invalid';

/** The summary text of one question's answer, or undefined when nothing is set. */
export const answerText = (view: ElicitationFieldView, values: ElicitationValues): string | undefined =>
  elicitationSummaryRows([view], values)[0]?.value;

/** Per-question validity (gating) and whether an answer is present. */
export const questionStatus = (view: ElicitationFieldView, values: ElicitationValues): QuestionStatus => {
  if (!canAcceptElicitation([view], values)) return 'invalid';
  return answerText(view, values) === undefined ? 'empty' : 'answered';
};

/**
 * An invalid question is flagged once the user has moved past it or tried to submit (`attention`), or at once when
 * a value they set breaks its constraints.
 */
export const isFlagged = (view: ElicitationFieldView, values: ElicitationValues, attention: boolean): boolean =>
  questionStatus(view, values) === 'invalid' && (attention || answerText(view, values) !== undefined);

export const flagMessage = (view: ElicitationFieldView, values: ElicitationValues): string => {
  if (view.kind === 'unsupported') return 'Unsupported field';
  const error = elicitationFieldError(view, values[view.name]);
  if (error !== undefined) return error;
  if (view.kind === 'multi' && answerText(view, values) !== undefined) {
    return `Pick ${view.minItems ?? 0}–${view.maxItems ?? 'any'}`;
  }
  return view.required ? 'Required' : 'Answer or skip';
};

/**
 * Whether answering `view` moves on to the next question by itself: a single choice or boolean with a value, no
 * "Other" text and no note, and not the last question (the last one is always submitted explicitly).
 */
export const autoAdvances = (view: ElicitationFieldView, values: ElicitationValues, isLast: boolean): boolean => {
  if (isLast) return false;
  if (view.kind === 'boolean') return true;
  if (view.kind !== 'single' || view.note !== undefined) return false;
  if (view.other !== undefined && values[view.other.name] !== undefined) return false;
  return values[view.name] !== undefined;
};

type ChoiceView = Extract<ElicitationFieldView, { kind: 'single' | 'multi' }>;

/** Single select: pick `value` and clear "Other". */
export const selectOption = (view: ChoiceView, value: string, values: ElicitationValues): ElicitationValues => ({
  ...values,
  ...(view.other && { [view.other.name]: undefined }),
  [view.name]: value,
});

/** Multi select: flip `value` in the selection. */
export const toggleOption = (view: ChoiceView, value: string, values: ElicitationValues): ElicitationValues => {
  const raw = values[view.name];
  const selected: readonly string[] = Array.isArray(raw) ? raw : [];
  return {
    ...values,
    [view.name]: selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value],
  };
};

/** Check "Other" (empty text if unset); single select drops its picked option. */
export const checkOther = (
  view: ChoiceView,
  other: ElicitationOther,
  values: ElicitationValues,
): ElicitationValues => ({
  ...values,
  [other.name]: values[other.name] ?? '',
  ...(view.kind === 'single' && { [view.name]: undefined }),
});

/** Uncheck "Other" by clearing its text. */
export const uncheckOther = (other: ElicitationOther, values: ElicitationValues): ElicitationValues => ({
  ...values,
  [other.name]: undefined,
});

/** Set the "Other" text; single select drops its picked option. */
export const setOtherText = (
  view: ChoiceView,
  other: ElicitationOther,
  text: string,
  values: ElicitationValues,
): ElicitationValues => ({
  ...values,
  [other.name]: text,
  ...(view.kind === 'single' && { [view.name]: undefined }),
});

/** Set the note text; empty clears it. Never touches the selection. */
export const setNoteText = (note: ElicitationNote, text: string, values: ElicitationValues): ElicitationValues => ({
  ...values,
  [note.name]: text === '' ? undefined : text,
});

/** Skip: forget everything entered for `view` (its answer, "Other" text and note). */
export const clearQuestion = (view: ElicitationFieldView, values: ElicitationValues): ElicitationValues => ({
  ...values,
  [view.name]: undefined,
  ...((view.kind === 'single' || view.kind === 'multi') && {
    ...(view.other && { [view.other.name]: undefined }),
    ...(view.note && { [view.note.name]: undefined }),
  }),
});
