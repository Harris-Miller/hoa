import { RegistryContext, useAtomValue } from '@effect/atom-react';
import { AsyncResult } from 'effect/reactivity';
import { useContext, useEffect } from 'react';
import type { FC, ReactNode } from 'react';

import { providerBootstrapDoneAtom } from '../atoms/backendState.atoms.ts';
import { userSettingsDocumentAtom } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import { GateProgress } from './startupGateParts.tsx';

export const ProviderBootstrapGate: FC<{ readonly children: ReactNode }> = ({ children }) => {
  const registry = useContext(RegistryContext);
  const settings = useAtomValue(userSettingsDocumentAtom);
  const loaded = AsyncResult.isSuccess(settings);
  useEffect(() => {
    if (loaded) registry.set(providerBootstrapDoneAtom, true);
  }, [loaded, registry]);
  return loaded ? children : <GateProgress label="Preparing providers…" />;
};
