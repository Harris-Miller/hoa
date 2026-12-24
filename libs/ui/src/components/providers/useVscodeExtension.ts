/** Hooks and copy shared by the VS Code extension row and the launch-time update dialog. */
import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { Cause } from 'effect';
import { AsyncResult } from 'effect/reactivity';

import { installVscodeExtensionAtomFn, vscodeExtensionAvailabilityAtom } from '../../atoms/boundHarnessAtoms.ts';
import type { VscodeExtensionAvailability } from '../../host/vscodeExtension.ts';

export const RELOAD_WINDOW_NOTE = 'Reload Window in open VS Code windows to activate it.';

/** The CLI's stderr (carried by the host failure message), not a pretty-printed cause with a stack. */
export const failureMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const useVscodeExtensionAvailability = (): VscodeExtensionAvailability =>
  AsyncResult.getOrElse(useAtomValue(vscodeExtensionAvailabilityAtom), (): VscodeExtensionAvailability => ({
    _tag: 'Hidden',
  }));

/** Install / Update as an `AsyncResult` view: the CLI's error, or success. */
export const useInstallVscodeExtension = () => {
  const result = useAtomValue(installVscodeExtensionAtomFn);
  const install = useAtomSet(installVscodeExtensionAtomFn);
  return {
    error: AsyncResult.isFailure(result) ? failureMessage(Cause.squash(result.cause)) : undefined,
    install: () => {
      install(undefined);
    },
    installed: AsyncResult.isSuccess(result),
    installing: result.waiting,
  };
};
