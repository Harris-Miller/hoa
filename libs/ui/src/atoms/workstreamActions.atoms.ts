import type { StoreSessionRef as WorkstreamSession } from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';

import { workstreamDefaultChanged } from '../analytics/catalog.ts';
import { trackEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import {
  createWorkstreamIn,
  deleteWorkstreamIn,
  orphanSessionIn,
  projectDefaultOf,
  renameWorkstreamIn,
  setWorkstreamArchivedIn,
  setWorkstreamDefaultIn,
  startSessionInWorkstream,
  startSessionInWorkstreamDefault,
} from './workstreamActions.ts';
import type { WorkstreamSessionTarget } from './workstreamActions.ts';
import { adoptIntoWorkstream } from './workstreams.atoms.ts';

export const createWorkstreamActionAtoms = ({ atomRuntime }: Pick<HostRuntimeBag, 'atomRuntime'>) => {
  const createWorkstreamAtomFn = atomRuntime
    .fn((name: string, get: Atom.FnContext) => createWorkstreamIn(get.registry, name))
    .pipe(Atom.keepAlive);

  const renameWorkstreamAtomFn = atomRuntime
    .fn((arg: { readonly id: string; readonly name: string }, get: Atom.FnContext) =>
      renameWorkstreamIn(get.registry, arg.id, arg.name),
    )
    .pipe(Atom.keepAlive);

  const deleteWorkstreamAtomFn = atomRuntime
    .fn((id: string, get: Atom.FnContext) => deleteWorkstreamIn(get.registry, id))
    .pipe(Atom.keepAlive);

  const setWorkstreamArchivedAtomFn = atomRuntime
    .fn((arg: { readonly id: string; readonly archived: boolean }, get: Atom.FnContext) =>
      setWorkstreamArchivedIn(get.registry, arg.id, arg.archived),
    )
    .pipe(Atom.keepAlive);

  const adoptSessionAtomFn = atomRuntime
    .fn((arg: { readonly workstreamId: string; readonly session: WorkstreamSession }, get: Atom.FnContext) =>
      adoptIntoWorkstream(get.registry, arg.workstreamId, arg.session),
    )
    .pipe(Atom.keepAlive);

  const orphanSessionAtomFn = atomRuntime
    .fn((session: WorkstreamSession, get: Atom.FnContext) => orphanSessionIn(get.registry, session))
    .pipe(Atom.keepAlive);

  const startSessionInWorkstreamAtomFn = atomRuntime
    .fn((arg: { readonly target: WorkstreamSessionTarget; readonly workstreamId: string }, get: Atom.FnContext) =>
      startSessionInWorkstream(get.registry, arg.workstreamId, arg.target),
    )
    .pipe(Atom.keepAlive);

  const startSessionInWorkstreamDefaultAtomFn = atomRuntime
    .fn((workstreamId: string, get: Atom.FnContext) =>
      startSessionInWorkstreamDefault(get.registry, workstreamId).pipe(
        Effect.withSpan('startSessionInWorkstreamDefaultAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const setWorkstreamDefaultAtomFn = atomRuntime
    .fn(
      (
        arg: {
          readonly id: string;
          readonly value: { readonly additionalDirectories: readonly string[]; readonly cwd: string } | null;
        },
        get: Atom.FnContext,
      ) =>
        setWorkstreamDefaultIn(get.registry, arg.id, arg.value).pipe(
          trackEvent(workstreamDefaultChanged(arg.value === null ? 'cleared' : 'set')),
          Effect.withSpan('setWorkstreamDefaultAtomFn', { root: true }),
        ),
    )
    .pipe(Atom.keepAlive);

  const projectDefaultAtomFn = atomRuntime
    .fn((projectId: string, get: Atom.FnContext) => projectDefaultOf(get.registry, projectId))
    .pipe(Atom.keepAlive);

  return {
    adoptSessionAtomFn,
    createWorkstreamAtomFn,
    deleteWorkstreamAtomFn,
    orphanSessionAtomFn,
    projectDefaultAtomFn,
    setWorkstreamArchivedAtomFn,
    setWorkstreamDefaultAtomFn,
    startSessionInWorkstreamAtomFn,
    startSessionInWorkstreamDefaultAtomFn,
    renameWorkstreamAtomFn,
  };
};
