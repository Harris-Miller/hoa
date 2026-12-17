import { CreateElicitationFormRequest, CreateElicitationUrlSessionRequest } from '@lib/effect-acp';
import type { CreateElicitationRequestBody, ElicitationContent } from '@lib/effect-acp';
import { Schema } from 'effect';
import { XIcon } from 'lucide-react';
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

import type { ElicitationSummary } from '../../../host/sessionUpdateReducer.ts';
import {
  canAcceptElicitation,
  elicitationContent,
  elicitationFieldViews,
  elicitationSummaryRows,
  initialElicitationValues,
} from './elicitationFormViews.ts';
import type { ElicitationValues } from './elicitationFormViews.ts';
import { ElicitationQuestionFields } from './ElicitationQuestionFields.tsx';
import type { ElicitationChange } from './ElicitationQuestionFields.tsx';
import { autoAdvances, clearQuestion } from './elicitationQuestionNav.ts';
import { PendingUrlElicitationCard } from './PendingUrlElicitationCard.tsx';

/** How long a picked answer stays visible before the form moves to the next question. */
const AUTO_ADVANCE_MS = 200;

const isTyping = (target: HTMLElement) =>
  (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'radio') ||
  target instanceof HTMLTextAreaElement ||
  target.isContentEditable;

const CancelButton: FC<{ readonly onCancel: () => void }> = ({ onCancel }) => (
  <Button aria-label="Cancel" onClick={onCancel} size="icon-sm" variant="ghost">
    <XIcon />
  </Button>
);

export const PendingElicitationCard: FC<{
  readonly agentTitle: string;
  readonly onAccept: (content: ElicitationContent, summary: ElicitationSummary) => void;
  readonly onCancel: () => void;
  readonly onDecline: () => void;
  readonly request: CreateElicitationRequestBody;
}> = ({ agentTitle, onAccept, onCancel, onDecline, request }) => {
  const formRequest = Schema.is(CreateElicitationFormRequest)(request) ? request : undefined;
  const views = formRequest === undefined ? [] : elicitationFieldViews(formRequest);
  const supported = views.flatMap(view => (view.kind === 'unsupported' ? [] : [view]));
  const unsupported = views.filter(view => view.kind === 'unsupported');
  const [values, setValues] = useState<ElicitationValues>(() => initialElicitationValues(views));
  const [current, setCurrent] = useState(supported[0]?.name ?? '');
  const formRef = useRef<HTMLFormElement>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const cancelAdvance = () => {
    clearTimeout(advanceTimer.current);
  };
  useEffect(() => cancelAdvance, []);
  // Focus lands inside the form so the Questionnaire's number shortcuts hear the keys; a text question takes its input.
  useEffect(() => {
    const form = formRef.current;
    const active = form?.querySelector<HTMLElement>('fieldset:not([hidden])');
    (active?.querySelector<HTMLElement>('[data-autofocus]') ?? active)?.focus();
  }, []);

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
    if (event.key !== 'Escape') return;
    event.preventDefault();
    const target = event.target as HTMLElement;
    if (isTyping(target)) {
      formRef.current?.querySelector<HTMLElement>('fieldset:not([hidden])')?.focus();
    } else {
      onCancel();
    }
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape is card-scoped on purpose: a window listener would steal the Composer's keys
    <div
      className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3 text-sm outline-none"
      aria-label={`${agentTitle} asks`}
      onKeyDown={onKeyDown}
      role="group"
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{agentTitle} asks</span>
          <span className="font-medium wrap-anywhere">{formRequest.message}</span>
        </div>
        <CancelButton onCancel={onCancel} />
      </div>
      {unsupported.map(view => (
        <Alert key={view.name} variant="warning">
          <AlertDescription>
            Unsupported field “{view.name}” (type {view.kind === 'unsupported' ? view.type : ''}). Decline or cancel.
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
    </div>
  );
};
