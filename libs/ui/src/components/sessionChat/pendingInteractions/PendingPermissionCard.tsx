import type { RequestPermissionRequest } from '@lib/effect-acp';
import { isRecord } from '@lib/orchestration/harness/isRecord';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '#ui/item';

const toolCallTitle = (request: RequestPermissionRequest): string => {
  const { toolCall } = request;
  if (isRecord(toolCall) && typeof toolCall.title === 'string') {
    return toolCall.title;
  }
  if (isRecord(toolCall) && typeof toolCall.toolCallId === 'string') {
    return `Tool call ${toolCall.toolCallId}`;
  }
  return 'Tool call';
};

type PermissionOption = RequestPermissionRequest['options'][number];

/** The first `allow_once` is the default action; other allows are outlined, rejects are ghost. */
const optionVariant = (option: PermissionOption, defaultId: string | undefined) => {
  if (option.optionId === defaultId) return 'default';
  return option.kind.startsWith('allow') ? 'outline' : 'ghost';
};

export const PendingPermissionCard: FC<{
  readonly agentTitle: string;
  readonly onSelect: (optionId: string) => void;
  readonly request: RequestPermissionRequest;
}> = ({ agentTitle, onSelect, request }) => {
  const defaultId = request.options.find(option => option.kind === 'allow_once')?.optionId;
  return (
    <Item className="bg-muted/30" size="sm" variant="outline">
      <ItemContent>
        <ItemDescription className="line-clamp-none">{agentTitle} needs permission</ItemDescription>
        <ItemTitle className="line-clamp-none wrap-anywhere">{toolCallTitle(request)}</ItemTitle>
      </ItemContent>
      <ItemActions className="w-full flex-wrap">
        {request.options.map(option => (
          <Button
            key={option.optionId}
            onClick={() => {
              onSelect(option.optionId);
            }}
            size="sm"
            variant={optionVariant(option, defaultId)}
          >
            {option.name}
          </Button>
        ))}
      </ItemActions>
    </Item>
  );
};
