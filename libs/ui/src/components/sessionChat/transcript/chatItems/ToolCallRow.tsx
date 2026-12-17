import {
  ArrowLeftRight,
  Brain,
  FileText,
  FolderInput,
  Globe,
  Pencil,
  Search,
  SquareTerminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { FC, ReactNode } from 'react';

import { CodeBlock, CodeBlockContent } from '#ui/code-block';
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '#ui/trace';

import type { ToolKind } from '../../../../host/sessionUpdateReducer.ts';
import type { TitleSegment } from './toolCallTitleSegments.ts';

const TOOL_KIND_ICONS: Record<ToolKind, LucideIcon> = {
  delete: Trash2,
  edit: Pencil,
  execute: SquareTerminal,
  fetch: Globe,
  move: FolderInput,
  other: Wrench,
  read: FileText,
  search: Search,
  switch_mode: ArrowLeftRight,
  think: Brain,
};

const ToolCallResult: FC<{ command?: string; resultText?: string }> = ({ command, resultText }) => (
  <div className="flex flex-col gap-1">
    {command === undefined || command.length === 0 ? null : (
      <CodeBlock size="sm">
        <CodeBlockContent className="max-h-64" wrap>{`$ ${command}`}</CodeBlockContent>
      </CodeBlock>
    )}
    {resultText === undefined || resultText.length === 0 ? null : (
      <CodeBlock size="sm">
        <CodeBlockContent className="max-h-64" wrap>
          {resultText}
        </CodeBlockContent>
      </CodeBlock>
    )}
  </div>
);

/** ACP status → Trace line state; `completed` and `cancelled` show no state. */
const traceStatus = (status: string): 'error' | 'pending' | 'running' | undefined => {
  switch (status) {
    case 'failed':
      return 'error';
    case 'in_progress':
      return 'running';
    case 'pending':
      return 'pending';
    default:
      return undefined;
  }
};

/**
 * One tool call as a Trace line: kind icon, title (links via `renderLink`), status when not completed. Expandable to
 * its command and result (Code Blocks) unless `preview`; a failed call starts open. Closed content is unmounted so long histories stay light.
 */
export const ToolCallRow: FC<{
  readonly command?: string;
  readonly preview?: boolean;
  readonly renderLink: (segment: { readonly href: string; readonly text: string }) => ReactNode;
  readonly resultText?: string;
  readonly status: string;
  readonly title: readonly TitleSegment[];
  readonly toolKind?: ToolKind;
}> = ({ command, preview = false, renderLink, resultText, status, title, toolKind }) => {
  // Reader's choice wins once made; until then a failure is open, and so is a running call that has output.
  const [open, setOpen] = useState<boolean>();
  const hasResult = resultText !== undefined && resultText.length > 0;
  const expandable = !preview && (command !== undefined || resultText !== undefined);
  const Icon = toolKind === undefined ? Wrench : TOOL_KIND_ICONS[toolKind];
  const line = (
    <TraceLine status={traceStatus(status)}>
      <TraceIcon>
        <Icon />
      </TraceIcon>
      <TraceTitle>
        {title.map((segment, index) =>
          'href' in segment ? (
            // eslint-disable-next-line react/no-array-index-key
            <span key={index}>{renderLink(segment)}</span>
          ) : (
            segment.text
          ),
        )}
      </TraceTitle>
      {status === 'completed' ? null : <TraceDescription>{status}</TraceDescription>}
    </TraceLine>
  );
  if (!expandable) return <div className="px-1 py-0.5">{line}</div>;
  return (
    <TraceCollapsible
      className="px-1 py-0.5"
      open={open ?? (status === 'failed' || (status === 'in_progress' && hasResult))}
      onOpenChange={setOpen}
    >
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent keepMounted={false}>
        <ToolCallResult command={command} resultText={resultText} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
};
