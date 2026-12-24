import { resolve, sep } from 'node:path';

import {
  HOA_DEV_HOME_DIRNAME,
  HOA_HOME_DIRNAME,
  LaunchTargetSchema,
  PROVIDER_CURRENT_FILENAME,
  PROVIDERS_DIRNAME,
} from '@lib/hoa-home';
import { Schema } from 'effect';

const isLaunchTarget = Schema.is(LaunchTargetSchema);

/** The HOA home of this extension, matching the webview's: `HOA_HOME` when set, else the profile's directory. */
export const extensionHoaHome = (homedir: string, override: string | undefined, isDevProfile: boolean): string =>
  override !== undefined && override !== ''
    ? resolve(override)
    : resolve(homedir, isDevProfile ? HOA_DEV_HOME_DIRNAME : HOA_HOME_DIRNAME);

/** True only for `<hoa home>/providers/<launch-target>/current.json` with no traversal. */
export const isProviderCurrentJsonPath = (hoaHome: string, path: string): boolean => {
  const providersRoot = resolve(hoaHome, PROVIDERS_DIRNAME);
  const resolved = resolve(path);
  if (resolved !== path || !resolved.startsWith(providersRoot + sep)) {
    return false;
  }
  const segments = resolved.slice(providersRoot.length + 1).split(sep);
  return segments.length === 2 && isLaunchTarget(segments[0]) && segments[1] === PROVIDER_CURRENT_FILENAME;
};
