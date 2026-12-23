/** Launch-time dialog offering the bundled VS Code extension when the installed version differs. Independent of "Show Providers on startup". */
import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { useState } from 'react';
import type { FC } from 'react';

import { installVscodeExtensionAtomFn, skippedExtensionVersionAtom } from '../../atoms/boundHarnessAtoms.ts';
import { compareExtensionVersions, shouldOfferExtensionUpdate } from '../../host/vscodeExtension.ts';
import { ManualInstallSteps } from './ManualInstallSteps.tsx';
import { failureMessage, RELOAD_WINDOW_NOTE, useVscodeExtensionAvailability } from './useVscodeExtension.ts';
import { VscodeExtensionUpdateDialogView } from './VscodeExtensionUpdateDialogView.tsx';

/** Once an update starts, the dialog owns what it shows: a refreshed availability must not close it mid-flow. */
type Update =
  | { readonly _tag: 'Idle' }
  | { readonly _tag: 'Done' | 'Running'; readonly comparison: string; readonly version: string }
  | {
      readonly _tag: 'Failed';
      readonly comparison: string;
      readonly message: string;
      readonly path: string;
      readonly version: string;
    };

/** Relates the bundled version to the installed one; says only "differs from" when the order is unknown. */
const describeComparison = (bundled: string, installed: string | undefined): string => {
  if (installed === undefined) {
    return '';
  }
  const order = compareExtensionVersions(bundled, installed);
  const relation =
    order === 'bundled-newer' ? 'newer than' : order === 'bundled-older' ? 'older than' : 'different from';
  return `, ${relation} the v${installed} installed in VS Code`;
};

export const VscodeExtensionUpdateDialog: FC = () => {
  const availability = useVscodeExtensionAvailability();
  const skipped = useAtomValue(skippedExtensionVersionAtom);
  const skip = useAtomSet(skippedExtensionVersionAtom);
  const install = useAtomSet(installVscodeExtensionAtomFn, { mode: 'promise' });
  const [update, setUpdate] = useState<Update>({ _tag: 'Idle' });
  const [open, setOpen] = useState(true);

  const offered =
    availability._tag === 'Ready' &&
    shouldOfferExtensionUpdate(availability.state, availability.bundled.version, skipped);
  if (!open || !(offered || update._tag !== 'Idle')) {
    return null;
  }
  const version =
    update._tag === 'Idle' ? (availability._tag === 'Ready' ? availability.bundled.version : '') : update.version;
  const comparison =
    update._tag === 'Idle'
      ? availability._tag === 'Ready'
        ? describeComparison(availability.bundled.version, availability.installed)
        : ''
      : update.comparison;
  const close = () => {
    setOpen(false);
  };
  const runUpdate = () => {
    if (availability._tag !== 'Ready') {
      return;
    }
    const { path, version: nextVersion } = availability.bundled;
    const snapshot = describeComparison(nextVersion, availability.installed);
    setUpdate({ _tag: 'Running', comparison: snapshot, version: nextVersion });
    install(undefined).then(
      () => {
        setUpdate({ _tag: 'Done', comparison: snapshot, version: nextVersion });
      },
      (error: unknown) => {
        setUpdate({ _tag: 'Failed', comparison: snapshot, message: failureMessage(error), path, version: nextVersion });
      },
    );
  };

  return (
    <VscodeExtensionUpdateDialogView
      comparison={comparison}
      onClose={close}
      onInstall={runUpdate}
      onSkip={() => {
        skip(version);
        close();
      }}
      reloadNote={RELOAD_WINDOW_NOTE}
      status={
        update._tag === 'Failed'
          ? { _tag: 'Failed', manualSteps: <ManualInstallSteps path={update.path} />, message: update.message }
          : { _tag: update._tag }
      }
      version={version}
    />
  );
};
