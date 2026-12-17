import type { ElicitationContent, RequestPermissionRequest } from '@lib/effect-acp';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Collapsible, CollapsibleContent, CollapsibleIndicator, CollapsibleTrigger } from '#ui/collapsible';

import type { ElicitationSummary } from '../../host/sessionUpdateReducer.ts';
import { PendingElicitationCard } from '../sessionChat/pendingInteractions/PendingElicitationCard.tsx';
import {
  ELICITATION_SECTIONS,
  PERMISSION_SCENARIOS,
} from '../sessionChat/pendingInteractions/pendingInteractionScenarios.ts';
import type {
  ElicitationScenario,
  PermissionScenario,
} from '../sessionChat/pendingInteractions/pendingInteractionScenarios.ts';
import { PendingPermissionCard } from '../sessionChat/pendingInteractions/PendingPermissionCard.tsx';
import { ElicitationSummaryView } from '../sessionChat/transcript/chatItems/ElicitationSummaryView.tsx';

const JsonBlock: FC<{ readonly label: string; readonly value: unknown }> = ({ label, value }) => (
  <Collapsible className="rounded-lg bg-muted/50">
    <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start font-mono text-xs">
      {label}
      <CollapsibleIndicator />
    </CollapsibleTrigger>
    <CollapsibleContent keepMounted={false}>
      <pre className="m-0 overflow-auto px-3 pb-3 font-mono text-xs whitespace-pre-wrap">
        {JSON.stringify(value, null, 2)}
      </pre>
    </CollapsibleContent>
  </Collapsible>
);

const REQUEST_ID = 1;

const ScenarioShell: FC<{
  readonly children: React.ReactNode;
  readonly onReset: () => void;
  readonly title: string;
}> = ({ children, onReset, title }) => (
  <div className="flex flex-col gap-2">
    <div className="flex items-center gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <Button onClick={onReset} size="xs" variant="ghost">
        Reset
      </Button>
    </div>
    {children}
  </div>
);

type ElicitationResult =
  | { readonly _tag: 'pending' }
  | { readonly _tag: 'accepted'; readonly content: ElicitationContent; readonly summary: ElicitationSummary }
  | { readonly _tag: 'ended'; readonly outcome: 'Cancelled' | 'Declined' };

const ElicitationScenarioView: FC<{ readonly scenario: ElicitationScenario }> = ({ scenario }) => {
  const [run, setRun] = useState(0);
  const [result, setResult] = useState<ElicitationResult>({ _tag: 'pending' });

  const reset = () => {
    setRun(n => n + 1);
    setResult({ _tag: 'pending' });
  };

  return (
    <ScenarioShell onReset={reset} title={scenario.title}>
      {result._tag === 'pending' ? (
        <PendingElicitationCard
          agentTitle="Claude"
          key={run}
          onAccept={(content, summary) => {
            setResult({ _tag: 'accepted', content, summary });
          }}
          onCancel={() => {
            setResult({ _tag: 'ended', outcome: 'Cancelled' });
          }}
          onDecline={() => {
            setResult({ _tag: 'ended', outcome: 'Declined' });
          }}
          request={scenario.request}
        />
      ) : null}
      {result._tag === 'ended' ? <p className="text-sm text-muted-foreground">{result.outcome}</p> : null}
      <JsonBlock
        label="elicitation/create request"
        value={{ id: REQUEST_ID, jsonrpc: '2.0', method: 'elicitation/create', params: scenario.request }}
      />
      {result._tag === 'accepted' ? (
        <>
          <JsonBlock
            label="elicitation/create response (Accept)"
            value={{ id: REQUEST_ID, jsonrpc: '2.0', result: { action: 'accept', content: result.content } }}
          />
          <ul className="m-0 list-none p-0">
            <ElicitationSummaryView
              item={{ ...result.summary, id: `playground-${scenario.title}`, kind: 'elicitation_summary' }}
            />
          </ul>
        </>
      ) : null}
    </ScenarioShell>
  );
};

type PermissionResult =
  | { readonly _tag: 'pending' }
  | { readonly _tag: 'selected'; readonly name: string; readonly optionId: string };

const permissionOptionName = (request: RequestPermissionRequest, optionId: string) =>
  request.options.find(option => option.optionId === optionId)?.name ?? optionId;

const PermissionScenarioView: FC<{ readonly scenario: PermissionScenario }> = ({ scenario }) => {
  const [run, setRun] = useState(0);
  const [result, setResult] = useState<PermissionResult>({ _tag: 'pending' });

  const reset = () => {
    setRun(n => n + 1);
    setResult({ _tag: 'pending' });
  };

  return (
    <ScenarioShell onReset={reset} title={scenario.title}>
      {result._tag === 'pending' ? (
        <PendingPermissionCard
          agentTitle="Claude"
          key={run}
          onSelect={optionId => {
            setResult({ _tag: 'selected', name: permissionOptionName(scenario.request, optionId), optionId });
          }}
          request={scenario.request}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Selected “{result.name}”</p>
      )}
      <JsonBlock
        label="session/request_permission request"
        value={{ id: REQUEST_ID, jsonrpc: '2.0', method: 'session/request_permission', params: scenario.request }}
      />
      {result._tag === 'selected' ? (
        <JsonBlock
          label="session/request_permission response"
          value={{
            id: REQUEST_ID,
            jsonrpc: '2.0',
            result: { outcome: { optionId: result.optionId, outcome: 'selected' } },
          }}
        />
      ) : null}
    </ScenarioShell>
  );
};

const Section: FC<{ readonly children: React.ReactNode; readonly title: string }> = ({ children, title }) => (
  <section className="flex flex-col gap-6">
    <h2 className="text-base font-semibold">{title}</h2>
    {children}
  </section>
);

/** Every Pending interaction variation the Chat can show, with the response (and transcript summary) it produces. */
export const ElicitationPlaygroundTab: FC = () => (
  <div className="flex max-w-3xl flex-col gap-10">
    <Section title="Permission">
      {PERMISSION_SCENARIOS.map(scenario => (
        <PermissionScenarioView key={scenario.title} scenario={scenario} />
      ))}
    </Section>
    {ELICITATION_SECTIONS.map(section => (
      <Section key={section.title} title={section.title}>
        {section.scenarios.map(scenario => (
          <ElicitationScenarioView key={scenario.title} scenario={scenario} />
        ))}
      </Section>
    ))}
  </div>
);
