import { resolve, sep } from 'node:path';

import { HOA_HOME_DIRNAME, LaunchTargetSchema, PROVIDER_CURRENT_FILENAME, PROVIDERS_DIRNAME } from '@lib/hoa-home';
import { Schema } from 'effect';

const isLaunchTarget = Schema.is(LaunchTargetSchema);

/** True only for `<home>/.hoa/providers/<launch-target>/current.json` with no traversal. */
export const isProviderCurrentJsonPath = (homedir: string, path: string): boolean => {
  const providersRoot = resolve(homedir, HOA_HOME_DIRNAME, PROVIDERS_DIRNAME);
  const resolved = resolve(path);
  if (resolved !== path || !resolved.startsWith(providersRoot + sep)) {
    return false;
  }
  const segments = resolved.slice(providersRoot.length + 1).split(sep);
  return segments.length === 2 && isLaunchTarget(segments[0]) && segments[1] === PROVIDER_CURRENT_FILENAME;
};
