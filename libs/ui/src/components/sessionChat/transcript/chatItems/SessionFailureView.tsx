import { ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { cn } from '#ui/hoa/cn';

import type { ChatItemOf } from './chatItemOf.ts';

/** What each action does; an action without a handler (or hint) is not shown. */
export type SessionFailureHandlers = {
  /** `login`: a sign-in button, or a caption hint when the provider signs in outside the app. */
  readonly login?: { readonly hint: string; readonly onSignIn?: () => void };
  /** With the `retry` action: continues the Session with a fixed prompt. The Row supplies this or `onRetry`, not both. */
  readonly onContinue?: () => void;
  readonly onNewSession?: () => void;
  readonly onRetry?: () => void;
};

/** A Work item row, collapsed to its title; expanding reveals reason, details and actions. */
export const SessionFailureView: FC<{
  readonly handlers?: SessionFailureHandlers;
  readonly item: ChatItemOf<'session_failure'>;
}> = ({ handlers = {}, item }) => {
  const [open, setOpen] = useState(false);
  const { login, onContinue, onNewSession, onRetry } = handlers;
  const showContinue = item.actions.includes('retry') && onContinue !== undefined;
  const showRetry = item.actions.includes('retry') && onRetry !== undefined;
  const showLogin = item.actions.includes('login') && login !== undefined;
  const showNewSession = item.actions.includes('new_session') && onNewSession !== undefined;
  const hasButtons = showRetry || showNewSession || (showLogin && login.onSignIn !== undefined);
  return (
    <li className="block py-0">
      <Collapsible
        onOpenChange={next => {
          setOpen(next);
        }}
        open={open}
      >
        <div className="flex items-center gap-2">
          <CollapsibleTrigger className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-1 py-0.5 text-start focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <TriangleAlert
              aria-label={item.severity}
              className={cn(
                'size-4 shrink-0',
                item.severity === 'error' ? 'text-destructive' : 'text-warning-foreground',
              )}
              role="img"
            />
            <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
            {open ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}
          </CollapsibleTrigger>
          {showContinue ? (
            <Button onClick={onContinue} size="sm">
              Continue
            </Button>
          ) : null}
        </div>
        <CollapsibleContent disableAnimation keepMounted={false}>
          <div className="flex flex-col gap-1 pt-1 pl-7">
            {item.reason === undefined ? null : <p className="m-0 text-sm text-muted-foreground">{item.reason}</p>}
            {item.details === undefined ? null : (
              <p className="m-0 text-sm whitespace-pre-wrap text-muted-foreground">{item.details}</p>
            )}
            {showLogin && login.onSignIn === undefined ? (
              <span className="text-xs text-muted-foreground">{login.hint}</span>
            ) : null}
            {hasButtons ? (
              <div className="flex gap-2">
                {showRetry ? (
                  <Button onClick={onRetry} size="sm" variant="outline">
                    Retry
                  </Button>
                ) : null}
                {showLogin && login.onSignIn !== undefined ? (
                  <Button onClick={login.onSignIn} size="sm" variant="outline">
                    Sign in
                  </Button>
                ) : null}
                {showNewSession ? (
                  <Button onClick={onNewSession} size="sm" variant="outline">
                    New session
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
};
