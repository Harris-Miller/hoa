import type { AcpAgentConnection, ListSessionsRequest, ListSessionsResponse } from '@lib/effect-acp';
import type { Effect } from 'effect';

import { declaresSessionIndex } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';

/** Page size asked of `session/list`: the smaller of Claude's (200) and Codex's (100) clamps; other providers ignore it. */
export const SESSION_LIST_PAGE_LIMIT = 100;

/** AIR session index list filter: always all rows; Show archived filters in the app (libs/ui ADR-0008). */
const sessionListArchivedAll = {
  _meta: {
    jetbrains: {
      air: {
        list: { archived: 'all', limit: SESSION_LIST_PAGE_LIMIT },
        version: 1,
      },
    },
  },
} satisfies { readonly _meta: NonNullable<ListSessionsRequest['_meta']> };

/** `session/list` payload for one cwd: the AIR meta only for launch targets declaring `sessionIndex`; plain ACP otherwise. */
export const listSessionsPayload = (launchTarget: AgentLaunchTarget, cwd: string) =>
  declaresSessionIndex(launchTarget) ? { ...sessionListArchivedAll, cwd } : { cwd };

/** Safety cap on `session/list` pages followed for one launch target of one Import. */
export const MAX_LIST_PAGES = 100;

type ListAgent = Pick<AcpAgentConnection['agent'], 'session/list'>;
type ListPayload = Parameters<ListAgent['session/list']>[0];

/** One `session/list` page: the first when `cursor` is omitted, else the page that `cursor` names. */
export const listSessionPage = (
  agent: ListAgent,
  payload: Omit<ListPayload, 'cursor'>,
  cursor: string | undefined,
): Effect.Effect<ListSessionsResponse, unknown> =>
  agent['session/list'](cursor === undefined ? payload : { ...payload, cursor });
