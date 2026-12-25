import { CreateElicitationFormRequest, CreateElicitationUrlSessionRequest } from '@lib/effect-acp';
import type { CreateElicitationRequestBody, ElicitationContent } from '@lib/effect-acp';
import {
  canAcceptElicitation,
  elicitationContent,
  elicitationFieldViews,
  elicitationSummaryRows,
  initialElicitationValues,
} from '@lib/orchestration/harness/elicitationFormViews';
import type { ElicitationFieldView, ElicitationValues } from '@lib/orchestration/harness/elicitationFormViews';
import type { ElicitationSummary } from '@lib/orchestration/harness/sessionUpdateReducer';
import { Schema } from 'effect';
import { useEffect, useRef, useState } from 'react';
import type { FC, KeyboardEvent } from 'react';

import { Alert, AlertDescription } from '#ui/alert';
import { Button } from '#ui/button';
import { Item, ItemActions, ItemContent, ItemTitle } from '#ui/item';
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
} from '#ui/questionnaire';

import { ElicitationQuestionFields } from './ElicitationQuestionFields.tsx';
import type { ElicitationChange } from './ElicitationQuestionFields.tsx';
import { autoAdvances, clearQuestion } from './elicitationQuestionNav.ts';
import { PendingCardShell } from './PendingCardShell.tsx';
import { PendingUrlElicitationCard } from './PendingUrlElicitationCard.tsx';

/** How long a picked answer stays visible before the form moves to the next question. */
const AUTO_ADVANCE_MS = 200;

const isTyping = (target: HTMLElement) =>
  (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'radio') ||
  target instanceof HTMLTextAreaElement ||
  target.isContentEditable;

type UnsupportedView = Extract<ElicitationFieldView, { kind: 'unsupported' }>;
type SupportedView = Exclude<ElicitationFieldView, { kind: 'unsupported' }>;

const partitionViews = (views: readonly ElicitationFieldView[]) => {
  const supported: SupportedView[] = [];
  const unsupported: UnsupportedView[] = [];
  for (const view of views) {
    if (view.kind === 'unsupported') unsupported.push(view);
    else supported.push(view);
  }
  return { supported, unsupported };
};

export const PendingElicitationCard: FC<{
  readonly agentTitle: string;
  readonly onAccept: (content: ElicitationContent, summary: ElicitationSummary) => void;
  readonly onCancel: () => void;
  readonly onDecline: () => void;
  readonly request: CreateElicitationRequestBody;
}> = ({ agentTitle, onAccept, onCancel, onDecline, request }) => {
  const formRequest = Schema.is(CreateElicitationFormRequest)(request) ? request : undefined;
  const views = formRequest === undefined ? [] : elicitationFieldViews(formRequest);
  const { supported, unsupported } = partitionViews(views);
  const [values, setValues] = useState<ElicitationValues>(() => initialElicitationValues(views));
  const [current, setCurrent] = useState(supported[0]?.name ?? '');
  const formRef = useRef<HTMLFormElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const cancelAdvance = () => {
    clearTimeout(advanceTimer.current);
  };
  useEffect(() => cancelAdvance, []);
  // Focus lands inside the form so the Questionnaire's number shortcuts hear the keys; a text question takes its input.
  // Re-run on every question change: the Questionnaire focuses the new fieldset itself, so the input is re-focused after.
  useEffect(() => {
    const form = formRef.current;
    if (form === null) {
      cardRef.current?.focus(); // no form (nothing supported): the card itself takes focus so Esc still cancels
      return;
    }
    const active = form?.querySelector<HTMLElement>('fieldset:not([hidden])');
    (active?.querySelector<HTMLElement>('[data-autofocus]') ?? active)?.focus();
  }, [current]);

  if (Schema.is(CreateElicitationUrlSessionRequest)(request)) {
    return (
      <PendingUrlElicitationCard
        agentTitle={agentTitle}
        message={request.message}
        onAccept={onAccept}
        onCancel={onCancel}
        onDecline={onDecline}
        url={request.url}
      />
    );
  }

  if (formRequest === undefined) {
    return (
      <Item className="bg-muted/30" size="sm" variant="outline">
        <ItemContent>
          <ItemTitle className="line-clamp-none">Unsupported elicitation from {agentTitle}</ItemTitle>
        </ItemContent>
        <ItemActions className="w-full flex-wrap">
          <Button onClick={onDecline} size="sm" variant="outline">
            Decline
          </Button>
          <Button onClick={onCancel} size="sm" variant="ghost">
            Cancel
          </Button>
        </ItemActions>
      </Item>
    );
  }

  const canAccept = canAcceptElicitation(views, values);
  const blockedByUnsupported = unsupported.some(view => view.required);
  const accept = () => {
    if (!canAccept) return;
    onAccept(elicitationContent(values), {
      message: formRequest.message,
      rows: elicitationSummaryRows(views, values),
    });
  };

  const currentIndex = supported.findIndex(view => view.name === current);
  const goTo = (name: string) => {
    cancelAdvance();
    setCurrent(name);
  };
  const change = (index: number, next: ElicitationValues, kind: ElicitationChange) => {
    cancelAdvance();
    setValues(next);
    const view = supported[index];
    const following = supported[index + 1];
    if (kind === 'pick' && view !== undefined && following !== undefined) {
      if (autoAdvances(view, next, false)) {
        advanceTimer.current = setTimeout(() => {
          setCurrent(following.name);
        }, AUTO_ADVANCE_MS);
      }
    }
  };

  // Card-scoped, never window-level, so the Composer below keeps its keys.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    // Initial focus sits on the question's fieldset, which the Questionnaire's own Enter ignores: act like Next/Submit.
    if (event.key === 'Enter' && target instanceof HTMLFieldSetElement && !event.nativeEvent.isComposing) {
      const view = supported[currentIndex];
      if (view === undefined || !canAcceptElicitation([view], values)) return;
      event.preventDefault();
      formRef.current
        ?.querySelector<HTMLButtonElement>(
          '[data-slot=questionnaire-next][data-visible], [data-slot=questionnaire-submit][data-visible]',
        )
        ?.click();
      return;
    }
    // The Questionnaire numbers only the options; the digit after the last one focuses the "Other" input.
    const question = supported[currentIndex];
    if (
      /^[1-9]$/.test(event.key) &&
      !isTyping(target) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      (question?.kind === 'single' || question?.kind === 'multi') &&
      question.other !== undefined &&
      Number(event.key) === question.options.length + 1
    ) {
      event.preventDefault();
      formRef.current?.querySelector<HTMLElement>('fieldset:not([hidden]) [data-other]')?.focus();
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (isTyping(target)) {
      formRef.current?.querySelector<HTMLElement>('fieldset:not([hidden])')?.focus();
    } else {
      onCancel();
    }
  };

  return (
    <PendingCardShell
      agentTitle={agentTitle}
      message={formRequest.message}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
      ref={cardRef}
      tabIndex={-1}
    >
      {unsupported.map(view => (
        <Alert key={view.name} variant="warning">
          <AlertDescription>
            Unsupported field “{view.name}” (type {view.type}). Decline or cancel.
          </AlertDescription>
        </Alert>
      ))}
      {supported.length === 0 ? (
        <div className="flex items-center gap-2">
          <Button disabled={!canAccept} onClick={accept} size="sm">
            Accept
          </Button>
          <Button onClick={onDecline} size="sm" variant="ghost">
            Decline
          </Button>
        </div>
      ) : (
        <Questionnaire
          item={current}
          onItemChange={goTo}
          onSubmit={event => {
            event.preventDefault();
            accept();
          }}
          ref={formRef}
          shortcuts="numbers"
        >
          {supported.length > 1 ? <QuestionnaireProgress /> : null}
          {supported.map((view, index) => (
            <ElicitationQuestionFields
              key={view.name}
              onChange={(next, kind) => {
                change(index, next, kind);
              }}
              onPress={cancelAdvance}
              values={values}
              view={view}
            />
          ))}
          <div className="flex items-center gap-2">
            <Button onClick={onDecline} size="sm" variant="ghost">
              Decline
            </Button>
            <QuestionnaireActions className="flex-1">
              <QuestionnairePrevious size="sm" />
              <QuestionnaireSkip
                onClick={() => {
                  const view = supported[currentIndex];
                  if (view !== undefined) setValues(clearQuestion(view, values));
                }}
                size="sm"
              />
              <QuestionnaireNext size="sm" />
              <QuestionnaireSubmit disabled={blockedByUnsupported} size="sm" />
            </QuestionnaireActions>
          </div>
        </Questionnaire>
      )}
    </PendingCardShell>
  );
};
