import { homedir } from 'node:os';
import { join } from 'node:path';

import type { HubProfile } from '@lib/orchestration/protocol';

const nonEmpty = (value: string | undefined): string | undefined => (value === '' ? undefined : value);
const defaultHome = (target: HubProfile): string => join(homedir(), target === 'dev' ? '.hoa-dev' : '.hoa');

/** The HOA home the hub process and its launcher use; `HOA_HOME` overrides both profiles (tests). */
export const hubHome = (target: HubProfile = 'prod'): string => nonEmpty(process.env.HOA_HOME) ?? defaultHome(target);

/**
 * The other profile's home, which the hub imports from. `HOA_PEER_HOME` overrides it; an isolated `HOA_HOME` run without
 * one has no peer, so it never reads the real homes.
 */
export const peerHubHome = (target: HubProfile): string | undefined =>
  nonEmpty(process.env.HOA_PEER_HOME) ??
  (nonEmpty(process.env.HOA_HOME) === undefined ? defaultHome(target === 'dev' ? 'prod' : 'dev') : undefined);
