import { Bubble, BubbleContent } from '#ui/bubble';
import { Message, MessageContent, MessageFooter } from '#ui/message';

const meta = { title: 'UI/Message' };
export default meta;

export const Conversation = () => (
  <div className="flex max-w-xl flex-col gap-3">
    <Message align="end">
      <MessageContent>
        <Bubble align="end" variant="muted">
          <BubbleContent>Can you summarize the failing tests?</BubbleContent>
        </Bubble>
        <MessageFooter>Steering</MessageFooter>
      </MessageContent>
    </Message>
    <Message>
      <MessageContent>
        <Bubble variant="ghost">
          <BubbleContent>Two tests fail: both assume the previous collapsible default.</BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  </div>
);

export const BubbleVariants = () => (
  <div className="flex max-w-xl flex-col gap-2">
    {(['default', 'muted', 'secondary', 'outline', 'destructive', 'ghost'] as const).map(variant => (
      <Bubble key={variant} variant={variant}>
        <BubbleContent>{variant}</BubbleContent>
      </Bubble>
    ))}
  </div>
);
