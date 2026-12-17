import { Cause, Option } from 'effect';
import type { FC, ReactNode } from 'react';

/** Developer panel rendering of one Atom value, in the form that fits its kind (see {@link classifyValue}). */
import { Badge } from '#ui/badge';
import { cn } from '#ui/hoa/cn';

import {
  asyncResultState,
  bigintText,
  classifyValue,
  constructorName,
  dateIso,
  functionName,
  hiddenCount,
  hiddenItemsText,
  limitItems,
  MAX_DEPTH,
} from '../../atoms/atomValue.ts';
import type { ClassifiedValue } from '../../atoms/atomValue.ts';
import { DiagnosticPre } from './DiagnosticEntry.tsx';

const Mono: FC<{ readonly children: ReactNode; readonly muted?: boolean }> = ({ children, muted = false }) => (
  <span className={cn('font-mono text-xs break-all whitespace-pre-wrap', muted && 'text-muted-foreground')}>
    {children}
  </span>
);

const Pre = DiagnosticPre;

const Group: FC<{ readonly children: ReactNode; readonly depth: number; readonly summary: string }> = ({
  children,
  depth,
  summary,
}) => (
  <details open={depth === 0}>
    <summary className="cursor-pointer font-mono text-xs break-all">{summary}</summary>
    <div className="ml-1 flex flex-col gap-1 border-l border-border pt-1 pl-3">{children}</div>
  </details>
);

const Row: FC<{ readonly children: ReactNode; readonly label: ReactNode }> = ({ children, label }) => (
  <div className="flex gap-2">
    <div className="shrink-0">{typeof label === 'string' ? <Mono muted>{label}</Mono> : label}</div>
    <div className="min-w-0">{children}</div>
  </div>
);

/** First items with their position; position is the identity of a snapshot row. */
const indexed = <A,>(items: readonly A[]): readonly { readonly index: number; readonly item: A }[] =>
  limitItems(items).shown.map((item, index) => ({ index, item }));

const More: FC<{ readonly total: number }> = ({ total }) =>
  hiddenCount(total) > 0 ? <Mono muted>{hiddenItemsText(hiddenCount(total))}</Mono> : null;

/** One-line text for kinds shown inline; undefined for containers. */
const inlineText = (classified: ClassifiedValue): string | undefined => {
  switch (classified.kind) {
    case 'string':
      return `"${classified.value}"`;
    case 'date':
      return dateIso(classified.value);
    case 'function':
      return `ƒ ${functionName(classified.value)}`;
    case 'bigint':
      return bigintText(classified.value);
    case 'boolean':
    case 'null':
    case 'number':
    case 'symbol':
    case 'undefined':
      return String(classified.value);
    default:
      return undefined;
  }
};

/** Short one-line text for a collapsed row, or undefined when the kind has no useful one-liner. */
export const atomValuePreview = (value: unknown): string | undefined => {
  const text = inlineText(classifyValue(value));
  return text !== undefined && text.length > 60 ? `${text.slice(0, 60)}…` : text;
};

export const AtomValueView: FC<{ readonly depth?: number; readonly value: unknown }> = ({ depth = 0, value }) => {
  const classified = classifyValue(value);
  const next = depth + 1;
  const text = inlineText(classified);
  if (text !== undefined) {
    if (classified.kind === 'boolean') {
      return (
        <Badge className={classified.value ? 'bg-success/15 text-success-foreground' : undefined} variant="secondary">
          {text}
        </Badge>
      );
    }
    return (
      <Mono muted={classified.kind === 'null' || classified.kind === 'undefined' || classified.kind === 'function'}>
        {text}
      </Mono>
    );
  }
  if (depth >= MAX_DEPTH) {
    return <Mono muted>…</Mono>;
  }
  switch (classified.kind) {
    case 'option':
      return Option.isSome(classified.value) ? (
        <div className="flex gap-2">
          <Badge variant="secondary">Some</Badge>
          <AtomValueView depth={next} value={classified.value.value} />
        </div>
      ) : (
        <Badge variant="outline">None</Badge>
      );
    case 'async-result': {
      const result = classified.value;
      const state = asyncResultState(result);
      return (
        <div className="flex flex-col gap-1">
          <div className="flex gap-1">
            <Badge
              className={
                state === 'Success'
                  ? 'bg-success/15 text-success-foreground'
                  : state === 'Failure'
                    ? 'bg-destructive/15 text-destructive'
                    : undefined
              }
              variant="secondary"
            >
              {state}
            </Badge>
            {result.waiting ? <Badge variant="outline">waiting</Badge> : null}
          </div>
          {result._tag === 'Success' ? <AtomValueView depth={next} value={result.value} /> : null}
          {result._tag === 'Failure' ? <Pre>{Cause.pretty(result.cause)}</Pre> : null}
        </div>
      );
    }
    case 'cause':
      return <Pre>{Cause.pretty(classified.value)}</Pre>;
    case 'error':
      return <Mono>{`${classified.value.name}: ${classified.value.message}`}</Mono>;
    case 'array': {
      const items = classified.value;
      if (items.length === 0) {
        return <Mono muted>[]</Mono>;
      }
      return (
        <Group depth={depth} summary={`Array(${items.length})`}>
          {indexed(items).map(({ index, item }) => (
            <Row key={index} label={`${index}`}>
              <AtomValueView depth={next} value={item} />
            </Row>
          ))}
          <More total={items.length} />
        </Group>
      );
    }
    case 'set': {
      const items = [...classified.value];
      return (
        <Group depth={depth} summary={`Set(${items.length})`}>
          {indexed(items).map(({ index, item }) => (
            <AtomValueView depth={next} key={index} value={item} />
          ))}
          <More total={items.length} />
        </Group>
      );
    }
    case 'map': {
      const entries = [...classified.value];
      return (
        <Group depth={depth} summary={`Map(${entries.length})`}>
          {indexed(entries).map(({ index, item: [key, entry] }) => (
            <Row key={index} label={typeof key === 'string' ? key : <AtomValueView depth={next} value={key} />}>
              <AtomValueView depth={next} value={entry} />
            </Row>
          ))}
          <More total={entries.length} />
        </Group>
      );
    }
    case 'object': {
      const entries = Object.entries(classified.value);
      const name = constructorName(classified.value);
      if (entries.length === 0) {
        return <Mono muted>{`${name ?? ''}{}`}</Mono>;
      }
      return (
        <Group
          depth={depth}
          summary={`${name === undefined ? '' : `${name} `}{…} ${entries.length} ${entries.length === 1 ? 'key' : 'keys'}`}
        >
          {indexed(entries).map(({ item: [key, entry] }) => (
            <Row key={key} label={key}>
              <AtomValueView depth={next} value={entry} />
            </Row>
          ))}
          <More total={entries.length} />
        </Group>
      );
    }
    default:
      return null;
  }
};
