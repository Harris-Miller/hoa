import { XIcon } from 'lucide-react';
import type { ComponentProps, FC } from 'react';

import { Button } from '#ui/button';

/** The muted card of an elicitation: "{agent} asks", the message, and a Cancel X; the body goes in `children`. */
export const PendingCardShell: FC<
  Omit<ComponentProps<'div'>, 'aria-label' | 'role'> & {
    readonly agentTitle: string;
    readonly message: string;
    readonly onCancel: () => void;
  }
> = ({ agentTitle, children, message, onCancel, ...props }) => (
  <div
    className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
    aria-label={`${agentTitle} asks`}
    role="group"
    {...props}
  >
    <div className="flex items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">{agentTitle} asks</span>
        <span className="font-medium wrap-anywhere">{message}</span>
      </div>
      <Button aria-label="Cancel" onClick={onCancel} size="icon-sm" variant="ghost">
        <XIcon />
      </Button>
    </div>
    {children}
  </div>
);
