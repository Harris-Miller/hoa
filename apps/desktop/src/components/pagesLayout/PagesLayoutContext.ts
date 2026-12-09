import { createContext, useContext } from 'react';

export type PagesLayoutContextValue = {
  readonly closeLeftPanel: () => void;
  readonly leftPanelOpen: boolean;
  readonly onClientError: (error: unknown) => void;
  readonly openLeftPanel: () => void;
};

export const PagesLayoutContext = createContext<PagesLayoutContextValue | undefined>(undefined);

/** The shared left panel's state and the client-error handler, from the pages layout route. */
export const usePagesLayout = (): PagesLayoutContextValue => {
  const value = useContext(PagesLayoutContext);
  if (value === undefined) throw new Error('usePagesLayout must be used inside PagesLayout');
  return value;
};
