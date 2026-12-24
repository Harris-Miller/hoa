import { useMemo } from 'react';
import type { FC, ReactNode } from 'react';

import { ForkSurfaceContext, SessionChatSurfaceContext, useSessionChatSurfaceValue } from './useSessionChatSurface.tsx';

/** Computes the chat surface once per render; consumers read it via `useSessionChatSurface`. */
export const SessionChatSurfaceProvider: FC<{
  readonly children: ReactNode;
  readonly onClientError: (error: unknown) => void;
}> = ({ children, onClientError }) => {
  const value = useSessionChatSurfaceValue(onClientError);
  // oxlint-disable-next-line react-hooks/exhaustive-deps, react/use-memo -- memoized over every field of `value`
  const memo = useMemo(() => value, Object.values(value));
  const { canForkBase, forkUnavailableReason, requestFork, selectedLaunchTarget } = value;
  const fork = useMemo(
    () => ({ canForkBase, forkUnavailableReason, onClientError, requestFork, selectedLaunchTarget }),
    [canForkBase, forkUnavailableReason, onClientError, requestFork, selectedLaunchTarget],
  );
  return (
    <SessionChatSurfaceContext.Provider value={memo}>
      <ForkSurfaceContext.Provider value={fork}>{children}</ForkSurfaceContext.Provider>
    </SessionChatSurfaceContext.Provider>
  );
};
