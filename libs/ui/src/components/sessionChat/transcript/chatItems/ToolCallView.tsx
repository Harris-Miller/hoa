import type { FC, SyntheticEvent } from 'react';

import { useChatLinkProps } from '../../useChatLinkProps.ts';
import type { ChatItemOf } from './chatItemOf.ts';
import { ToolCallRow } from './ToolCallRow.tsx';
import { toolCallTitleSegments } from './toolCallTitleSegments.ts';

/** Wrap a handler so the event does not reach the enclosing disclosure button. */
const stopThen =
  <E extends SyntheticEvent>(handler: (event: E) => void) =>
  (event: E): void => {
    event.stopPropagation();
    handler(event);
  };

/** Link inside a disclosure row: opening it must not toggle the row. */
const TitleLink: FC<{ href: string; text: string }> = ({ href, text }) => {
  const linkProps = useChatLinkProps(href);
  return (
    <span className="text-primary underline">
      {linkProps === undefined ? (
        text
      ) : (
        <span
          className="cursor-pointer"
          {...linkProps}
          role="link"
          tabIndex={0}
          onClick={stopThen(linkProps.onClick)}
          onKeyDown={stopThen(linkProps.onKeyDown)}
        >
          {text}
        </span>
      )}
    </span>
  );
};

const renderTitleLink = (segment: { readonly href: string; readonly text: string }) => (
  <TitleLink href={segment.href} text={segment.text} />
);

/** `preview`: header row only, never expandable (collapsed Work region's latest item). */
export const ToolCallView: FC<{ item: ChatItemOf<'tool_call'>; preview?: boolean }> = ({ item, preview = false }) => (
  <li>
    <ToolCallRow
      command={item.command}
      preview={preview}
      renderLink={renderTitleLink}
      resultText={item.resultText}
      status={item.status}
      title={toolCallTitleSegments(item)}
      toolKind={item.toolKind}
    />
  </li>
);
