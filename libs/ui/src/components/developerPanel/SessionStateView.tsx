import { useAtomValue } from '@effect/atom-react';
import type { StoreSessionLink } from '@lib/hub/protocol';
import { Effect, Redacted } from 'effect';
import { useEffect, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Separator } from '#ui/separator';

import { selectedBackendHarnessSnapshotAtom, selectedSessionLaunchTargetAtom } from '../../atoms/backendState.atoms.ts';
import type {
  NormalizedConfigChoice,
  NormalizedConfigOption,
  NormalizedSelectConfigOption,
  SessionConfiguration,
  SessionSnapshot,
} from '../../host/acpSessionBootstrap.ts';
import { airRowMetaOf } from '../../host/airMeta.ts';
import { hubStore, onHubStoreEvent } from '../../host/hubStore.ts';
import type { AvailableCommand } from '../../host/sessionUpdateReducer.ts';
import { writeTextToClipboard } from '../../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../../hostRuntime.ts';
import { UsageCard } from '../sessionChat/usage/UsageCard.tsx';

export const SectionCard: FC<{ readonly children: ReactNode }> = ({ children }) => (
  <div className="rounded-lg border border-border bg-background p-3">{children}</div>
);

export const Section: FC<{ children: ReactNode; pending?: boolean; title: string }> = ({
  children,
  pending,
  title,
}) => (
  <div className="flex flex-col gap-2">
    <h3 className="m-0 text-xs font-semibold tracking-wider uppercase">{title}</h3>
    {pending === true ? <p className="m-0 text-sm text-muted-foreground">Pending…</p> : children}
  </div>
);

/** Small captioned subsection of a diagnostic section. */
export const Caption: FC<{ readonly children: ReactNode }> = ({ children }) => (
  <span className="text-xs text-muted-foreground">{children}</span>
);

const OptionChips: FC<{
  readonly currentId?: string;
  readonly options: readonly NormalizedConfigChoice[];
}> = ({ currentId, options }) => {
  if (options.length === 0) {
    return <p className="m-0 text-sm text-muted-foreground">None reported</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      {options.map(option => {
        const selected = option.id === currentId;
        return (
          <SectionCard key={option.id}>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Badge variant={selected ? 'default' : 'outline'}>{option.name}</Badge>
                {selected ? <span className="text-xs text-primary">current</span> : null}
              </div>
              <span className="font-mono text-xs text-muted-foreground">{option.id}</span>
              {option.description !== undefined ? (
                <p className="m-0 text-sm text-muted-foreground">{option.description}</p>
              ) : null}
            </div>
          </SectionCard>
        );
      })}
    </div>
  );
};

const ConfigOptionCard: FC<{ readonly option: NormalizedConfigOption }> = ({ option }) => (
  <SectionCard>
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{option.name}</span>
        <Badge variant="outline">{option.type}</Badge>
        {option.category !== undefined ? <Badge variant="outline">{option.category}</Badge> : null}
      </div>
      {option.description !== undefined ? (
        <p className="m-0 text-sm text-muted-foreground">{option.description}</p>
      ) : null}
      <p className="m-0 text-sm">
        Current:{' '}
        <strong>
          {option.currentValue === undefined
            ? '—'
            : option.type === 'boolean'
              ? String(option.currentValue)
              : option.currentValue}
        </strong>
      </p>
      {option.type === 'select' && option.choices.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {option.choices.map(choice => (
            <Badge
              key={choice.id}
              title={choice.description}
              variant={choice.id === option.currentValue ? 'default' : 'outline'}
            >
              {choice.name}
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  </SectionCard>
);

/** The `id` select option of a Session configuration (the selected model is the `model` option). */
const selectOption = (configuration: SessionConfiguration, id: string): NormalizedSelectConfigOption | undefined =>
  configuration.find((option): option is NormalizedSelectConfigOption => option.id === id && option.type === 'select');

export const SessionStateContent: FC<{
  readonly availableCommands?: readonly AvailableCommand[];
  readonly session?: SessionSnapshot;
  readonly showSessionDetails: boolean;
}> = ({ availableCommands, session, showSessionDetails }) => {
  const configuration = session?.configuration;
  const model = configuration === undefined ? undefined : selectOption(configuration, 'model');
  const mode = configuration === undefined ? undefined : selectOption(configuration, 'mode');

  return (
    <div className="flex flex-col gap-4">
      {showSessionDetails ? (
        <>
          <Section pending={configuration === undefined} title="Session">
            {configuration !== undefined ? (
              <div className="flex flex-col gap-3">
                {session?.sessionId !== undefined ? (
                  <div className="flex items-center gap-2">
                    <Badge className="font-mono" variant="secondary">
                      {session.sessionId}
                    </Badge>
                    <Button
                      onClick={() => {
                        hostRunPromise(writeTextToClipboard(session.sessionId)).catch(() => undefined);
                      }}
                      size="sm"
                      variant="ghost"
                    >
                      Copy
                    </Button>
                  </div>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <Caption>Usage</Caption>
                  {session?.usage === undefined ? (
                    <p className="m-0 text-sm text-muted-foreground">None reported</p>
                  ) : (
                    <UsageCard usage={session.usage} />
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Caption>Models</Caption>
                  <OptionChips currentId={model?.currentValue} options={model?.choices ?? []} />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Caption>Modes</Caption>
                  <OptionChips currentId={mode?.currentValue} options={mode?.choices ?? []} />
                </div>

                {configuration.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <Caption>Config options</Caption>
                    <div className="flex flex-col gap-2">
                      {configuration.map(option => (
                        <ConfigOptionCard key={option.id} option={option} />
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Section>

          <Separator />

          <Section pending={availableCommands === undefined} title="Commands">
            {availableCommands !== undefined ? (
              availableCommands.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">None reported</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                  {availableCommands.map(command => (
                    <li className="flex flex-col" key={command.name}>
                      <span className="font-mono text-sm font-semibold">{command.name}</span>
                      <span className="text-sm text-muted-foreground">{command.description}</span>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </Section>
        </>
      ) : null}
    </div>
  );
};

const ROW_FIELD_LABELS = [
  ['Activity state', 'activityState'],
  ['Model', 'model'],
  ['Cost', 'cost'],
  ['Fork source', 'forkSource'],
] as const;

/** What the Session History row of the selected session carries (the Agent's `session/list` row metadata). */
const HistoryRowState: FC<{ readonly sessionId: string }> = ({ sessionId }) => {
  const snapshot = useAtomValue(selectedBackendHarnessSnapshotAtom);
  const entry = snapshot?.sessionHistory.find(item => item.sessionId === sessionId);
  if (entry === undefined) {
    return <p className="m-0 text-sm text-muted-foreground">Not in Session History</p>;
  }
  const meta = airRowMetaOf(entry);
  const rows: readonly (readonly [string, string])[] = [
    ...ROW_FIELD_LABELS.map(([label, key]) => {
      const value = meta[key];
      return [label, value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : value] as const;
    }),
    ['Last prompt time', entry.lastPromptTime ?? '—'],
    ['Updated at', entry.updatedAt ?? '—'],
    ['Archived', String(entry.archived === true)],
    ['Unavailable', String('unavailable' in entry && entry.unavailable === true)],
  ];
  return (
    <div className="flex flex-col gap-1">
      {rows.map(([label, value]) => (
        <p className="m-0 text-sm" key={label}>
          <span className="text-muted-foreground">{label}: </span>
          <span className="font-mono">{value}</span>
        </p>
      ))}
    </div>
  );
};

const SessionLinks: FC<{ readonly sessionId: string }> = ({ sessionId }) => {
  const launchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  const [links, setLinks] = useState<readonly StoreSessionLink[]>([]);
  useEffect(() => {
    let generation = 0;
    const refresh = () => {
      generation += 1;
      const request = generation;
      if (launchTarget === undefined) return;
      hostRunPromise(
        hubStore
          .listSessionLinks({ launchTarget, sessionId })
          .pipe(
            Effect.catchCause(cause =>
              Effect.logWarning('session links read failed', Redacted.make(cause)).pipe(
                Effect.as<readonly StoreSessionLink[]>([]),
              ),
            ),
          ),
      ).then(
        rows => {
          if (request === generation) setLinks(rows);
        },
        () => {
          if (request === generation) setLinks([]);
        },
      );
    };
    refresh();
    const unsubscribe = onHubStoreEvent(event => {
      if (event._tag === 'connected' || (event.change.kind === 'sessions' && event.change.ids.includes(sessionId))) {
        refresh();
      }
    });
    return () => {
      generation += 1;
      unsubscribe();
    };
  }, [launchTarget, sessionId]);
  return (
    <Section title="Session links">
      {links.length === 0 ? (
        <p className="m-0 text-sm">None</p>
      ) : (
        links.map(link => (
          <p className="m-0 text-sm" key={JSON.stringify([link.kind, link.from, link.to])}>
            {link.kind}: {link.from.launchTarget} / {link.from.sessionId} → {link.to.launchTarget} / {link.to.sessionId}
            {link.handoffMode === null ? '' : ` (${link.handoffMode})`}
            {link.toolCallId === null ? '' : ` · tool call ${link.toolCallId}`}
            {link.createdAt === null ? '' : ` · ${new Date(link.createdAt).toISOString()}`}
          </p>
        ))
      )}
    </Section>
  );
};

/** Session State body for the Developer panel tab. */
export const SessionStateView: FC<{
  readonly session?: SessionSnapshot;
}> = ({ session }) => (
  <div className="flex flex-col gap-4">
    <SessionStateContent
      availableCommands={session?.availableCommands}
      session={session}
      showSessionDetails={session?.status === 'active'}
    />
    {session === undefined ? null : (
      <>
        <Separator />
        <SessionLinks key={session.sessionId} sessionId={session.sessionId} />
        <Separator />
        <Section title="History row">
          <HistoryRowState sessionId={session.sessionId} />
        </Section>
      </>
    )}
  </div>
);
