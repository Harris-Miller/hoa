import { useAtomValue } from '@effect/atom-react';
import { prepareChatMarkdownText } from '@lib/orchestration/harness/stripEmbeddedContextBlocks';
import type { FC } from 'react';

import { Bubble, BubbleContent } from '#ui/bubble';
import { Message, MessageContent, MessageFooter } from '#ui/message';

import { messageForkModeAtom } from '../../../../atoms/messageActions.atoms.ts';
import { CopyMessageButton } from '../CopyMessageButton.tsx';
import { ForkFromHereButton } from '../ForkFromHereButton.tsx';
import { ChatMarkdown } from '../markdown/ChatMarkdown.tsx';

export const AgentMessageView: FC<{ readonly id: string; readonly text: string }> = ({ id, text }) => {
  const markdown = prepareChatMarkdownText(text);
  const hasText = markdown.trim().length > 0;
  // The footer also renders for the fork button alone, when Copy is hidden.
  const hasFork = useAtomValue(messageForkModeAtom(id)) !== 'hidden';
  return (
    <li className="py-2">
      <Message>
        <MessageContent className="group/copy">
          <Bubble variant="ghost">
            <BubbleContent>
              <ChatMarkdown text={text} />
            </BubbleContent>
          </Bubble>
          {hasText || hasFork ? (
            <MessageFooter className="-ms-1.5 px-0">
              {hasText ? <CopyMessageButton getText={() => markdown} /> : null}
              <ForkFromHereButton itemId={id} />
            </MessageFooter>
          ) : null}
        </MessageContent>
      </Message>
    </li>
  );
};
