import type {
  ElicitationFieldView,
  ElicitationValue,
  ElicitationValues,
} from '@lib/orchestration/harness/elicitationFormViews';
import type { FC, KeyboardEvent } from 'react';

import {
  QuestionnaireChoice,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireTitle,
} from '#ui/questionnaire';

import {
  flagMessage,
  isFlagged,
  selectOption,
  setNoteText,
  setOtherText,
  toggleOption,
  uncheckOther,
} from './elicitationQuestionNav.ts';

/** `pick` is choosing a choice (may auto-advance); `edit` is typing, which never does. */
export type ElicitationChange = 'edit' | 'pick';

type SupportedView = Exclude<ElicitationFieldView, { kind: 'unsupported' }>;

/** Enter in a free-text box next to the choices acts like the Questionnaire's own Enter: Next, or Submit on the last. */
const pressNavigation = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.currentTarget.form
    ?.querySelector<HTMLButtonElement>(
      '[data-slot=questionnaire-next][data-visible], [data-slot=questionnaire-submit][data-visible]',
    )
    ?.click();
};

const Caption: FC<{ readonly view: SupportedView }> = ({ view }) =>
  view.caption === undefined ? null : <QuestionnaireDescription>{view.caption}</QuestionnaireDescription>;

/** One question's inputs inside a `Questionnaire`; the parent owns the values. Unsupported views are not rendered. */
export const ElicitationQuestionFields: FC<{
  readonly onChange: (next: ElicitationValues, change: ElicitationChange) => void;
  readonly values: ElicitationValues;
  readonly view: SupportedView;
  /** A click on a choice, even one already checked (which fires no change); cancels a pending auto-advance. */
  readonly onPress: () => void;
}> = ({ onChange, onPress, values, view }) => {
  const value = values[view.name];
  const isChoice = view.kind === 'single' || view.kind === 'multi';
  const otherChecked = isChoice && view.other !== undefined && values[view.other.name] !== undefined;
  const invalid = isFlagged(view, values, otherChecked);
  const set = (next: ElicitationValue, change: ElicitationChange) => {
    onChange({ ...values, [view.name]: next }, change);
  };
  const error = <QuestionnaireError>{flagMessage(view, values)}</QuestionnaireError>;

  if (view.kind === 'boolean') {
    return (
      <QuestionnaireItem invalid={invalid} name={view.name} required={view.required}>
        <QuestionnaireTitle>{view.label}</QuestionnaireTitle>
        <Caption view={view} />
        <QuestionnaireChoices>
          <QuestionnaireChoice
            checked={value === true}
            onClick={onPress}
            onChange={() => {
              set(true, 'pick');
            }}
            value="yes"
          >
            Yes
          </QuestionnaireChoice>
          <QuestionnaireChoice
            checked={value === false}
            onClick={onPress}
            onChange={() => {
              set(false, 'pick');
            }}
            value="no"
          >
            No
          </QuestionnaireChoice>
        </QuestionnaireChoices>
        {error}
      </QuestionnaireItem>
    );
  }

  if (isChoice) {
    const { note, other } = view;
    const multiple = view.kind === 'multi';
    const selected: readonly string[] = Array.isArray(value) ? value : [];
    return (
      <QuestionnaireItem invalid={invalid} multiple={multiple} name={view.name} required={view.required}>
        <QuestionnaireTitle>{view.label}</QuestionnaireTitle>
        <Caption view={view} />
        <QuestionnaireChoices>
          {view.options.map(option => (
            <QuestionnaireChoice
              checked={multiple ? selected.includes(option.value) : value === option.value}
              // Re-register selected choices when a note is cleared; Questionnaire tracks one answer for single choice.
              key={`${option.value}-${note !== undefined && Boolean(values[note.name])}`}
              onClick={onPress}
              onChange={() => {
                onChange(
                  multiple ? toggleOption(view, option.value, values) : selectOption(view, option.value, values),
                  'pick',
                );
              }}
              value={option.value}
            >
              {option.label}
            </QuestionnaireChoice>
          ))}
          {other === undefined ? null : (
            // No toggle: free text counts as the answer while it is non-empty (clearing it unselects).
            <QuestionnaireInput
              aria-keyshortcuts={view.options.length < 9 ? String(view.options.length + 1) : undefined}
              aria-label={other.placeholder}
              data-other
              onFocus={onPress}
              onChange={event => {
                const text = event.target.value;
                onChange(text === '' ? uncheckOther(other, values) : setOtherText(view, other, text, values), 'edit');
              }}
              placeholder={other.placeholder}
              value={typeof values[other.name] === 'string' ? String(values[other.name]) : ''}
            />
          )}
        </QuestionnaireChoices>
        {note === undefined ? null : (
          // A Questionnaire input, so a note alone counts as the answer of a required question.
          <QuestionnaireInput
            aria-label={note.placeholder}
            onFocus={onPress}
            onChange={event => {
              onChange(setNoteText(note, event.target.value, values), 'edit');
            }}
            onKeyDown={pressNavigation}
            placeholder={note.placeholder}
            value={typeof values[note.name] === 'string' ? String(values[note.name]) : ''}
          />
        )}
        {error}
      </QuestionnaireItem>
    );
  }

  const numeric = view.kind === 'number' || view.kind === 'integer';
  return (
    <QuestionnaireItem invalid={invalid} name={view.name} required={view.required}>
      <QuestionnaireTitle>{view.label}</QuestionnaireTitle>
      <Caption view={view} />
      <QuestionnaireInput
        aria-label={view.label}
        data-autofocus
        onChange={event => {
          const raw = event.target.value;
          set(numeric ? (raw === '' ? undefined : Number(raw)) : raw, 'edit');
        }}
        type={numeric ? 'number' : view.secret ? 'password' : 'text'}
        value={value === undefined ? '' : String(value)}
      />
      {error}
    </QuestionnaireItem>
  );
};
