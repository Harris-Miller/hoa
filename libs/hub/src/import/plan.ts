/**
 * The first-start import's rules as a pure function: decoded legacy documents in, the rows to insert out. Throwaway: it
 * carries the maintainer's existing data across once, and #594 removes it.
 *
 * - Membership is computed once with the rule the app used: a record with a Workspace file that is a Project belongs to
 *   that Workspace project, else it belongs to the directory Project at its cwd; otherwise it stays an unmatched legacy
 *   session (dormant, `project_id` null).
 * - Duplicate records for one `(launch target, session)`: the latest valid `updatedAt` wins, the later one in source order
 *   when timestamps tie or are missing. The winner's record is kept unchanged.
 * - Pins and Workstream memberships without a matching Tracked session are discarded; a session listed in several
 *   Workstreams belongs to the first in source order. Project, session, pin and member order are kept.
 */
import type {
  PinnedSessionsDocument,
  ProjectsDocument,
  TrackedSessionRecord,
  TrackedSessionsDocument,
  WorkstreamsDocument,
} from '@lib/hoa-home/legacy';
import {
  isWorkspaceFilePath,
  normalizeProjectDirectories,
  normalizeProjectPath,
  projectDirectoriesKey,
  WORKSPACE_FILE_EXTENSION,
} from '@lib/hoa-home/projectPaths';
import { Predicate } from 'effect';

import type { ProjectMembership } from '../storeProtocol.ts';

/** The decoded legacy documents of one launch target. */
export type LegacyTargetDocuments = {
  readonly launchTarget: string;
  readonly pinned: PinnedSessionsDocument;
  readonly tracked: TrackedSessionsDocument;
};

export type LegacyDocuments = {
  readonly projects: ProjectsDocument;
  /** In a deterministic order (by launch target name). */
  readonly targets: readonly LegacyTargetDocuments[];
  readonly workstreams: WorkstreamsDocument;
};

export type PlannedProject = {
  readonly additionalDirectories: readonly string[];
  readonly cwd: string | null;
  readonly dirsKey: string;
  readonly id: string;
  readonly kind: 'directory' | 'workspace';
  readonly name: string;
  readonly ordinal: number;
  readonly workspaceFile: string | null;
};

export type PlannedSession = {
  readonly cwd: string;
  readonly lastActivityAt: number | null;
  readonly launchTarget: string;
  readonly ordinal: number;
  readonly payload: TrackedSessionRecord;
  readonly pinOrdinal: number | null;
  readonly projectId: string | null;
  readonly projectMembership: ProjectMembership;
  readonly sessionId: string;
  readonly workstreamId: string | null;
  readonly workstreamOrdinal: number | null;
};

export type PlannedWorkstream = {
  readonly archived: boolean;
  readonly id: string;
  readonly name: string;
  readonly ordinal: number;
};

export type PlannedLink = {
  readonly from: { readonly launchTarget: string; readonly sessionId: string };
  readonly handoffMode: string | null;
  readonly to: { readonly launchTarget: string; readonly sessionId: string };
  readonly toolCallId: string | null;
};

export type ImportPlan = {
  readonly links: readonly PlannedLink[];
  readonly projects: readonly PlannedProject[];
  readonly sessions: readonly PlannedSession[];
  readonly workstreams: readonly PlannedWorkstream[];
};

const lastSegment = (path: string): string => {
  const segments = normalizeProjectPath(path).split(/[\\/]/u);
  const last = segments.at(-1) ?? '';
  return last === '' ? path : last;
};

/** The default Project name: the directory's name, or the Workspace file's name without its extension. */
const defaultName = (path: string, kind: 'directory' | 'workspace'): string => {
  const base = lastSegment(path);
  return kind === 'workspace' && base.toLowerCase().endsWith(WORKSPACE_FILE_EXTENSION)
    ? base.slice(0, -WORKSPACE_FILE_EXTENSION.length)
    : base;
};

/** A timestamp, or `undefined` when the value is absent or not a date. */
const timeOf = (value: unknown): number | undefined => {
  if (typeof value !== 'string' || value === '') {
    return undefined;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
};

/** The AIR `lastPromptAt` the app stored under `_meta.jetbrains.air`. */
const lastPromptAtOf = (record: TrackedSessionRecord): number | undefined => {
  const { _meta: meta } = record;
  const jetbrains = Predicate.isObject(meta) ? meta.jetbrains : undefined;
  const air = Predicate.isObject(jetbrains) ? jetbrains.air : undefined;
  return Predicate.isObject(air) ? timeOf(air.lastPromptAt) : undefined;
};

const directoryProject = (path: string, document: ProjectsDocument, id: string, ordinal: number): PlannedProject => {
  const directories = normalizeProjectDirectories(path, document.additionalDirectories?.[path] ?? []);
  return {
    additionalDirectories: directories,
    cwd: path,
    dirsKey: projectDirectoriesKey(directories),
    id,
    kind: 'directory',
    name: defaultName(path, 'directory'),
    ordinal,
    workspaceFile: null,
  };
};

const planProjects = (document: ProjectsDocument, newId: () => string) => {
  const projects: PlannedProject[] = [];
  /** Every path as stored in `projects.json`, by the Project it became: the membership rule compares against these. */
  const idByStoredPath = new Map<string, string>();
  const idByNormalizedPath = new Map<string, string>();
  for (const stored of document.projects) {
    const path = normalizeProjectPath(stored);
    const existing = idByNormalizedPath.get(path);
    if (existing === undefined) {
      const id = newId();
      idByNormalizedPath.set(path, id);
      idByStoredPath.set(stored, id);
      projects.push(
        isWorkspaceFilePath(path)
          ? {
              additionalDirectories: [],
              cwd: null,
              dirsKey: '',
              id,
              kind: 'workspace',
              name: defaultName(path, 'workspace'),
              ordinal: projects.length + 1,
              workspaceFile: path,
            }
          : directoryProject(path, document, id, projects.length + 1),
      );
    } else {
      idByStoredPath.set(stored, existing);
    }
  }
  return { idByStoredPath, projects };
};

/** The rule the app used to group, list and stop tracking: a Workspace file that is a Project, else the directory Project at the cwd. */
const projectIdOf = (record: TrackedSessionRecord, idByStoredPath: ReadonlyMap<string, string>): string | undefined => {
  const { workspaceFile } = record;
  if (workspaceFile !== undefined && isWorkspaceFilePath(workspaceFile)) {
    const workspace = idByStoredPath.get(workspaceFile);
    if (workspace !== undefined) {
      return workspace;
    }
  }
  return idByStoredPath.get(record.cwd);
};

type Candidate = { readonly index: number; readonly record: TrackedSessionRecord };

/** One launch target's records in source order (cwd groups, then records), duplicates resolved to one winner each, still in source order. */
const winnersOf = (document: TrackedSessionsDocument): readonly TrackedSessionRecord[] => {
  const candidates: Candidate[] = Object.values(document.cwds)
    .flat()
    .map((record, index) => ({ index, record }));
  const best = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const current = best.get(candidate.record.sessionId);
    const next = timeOf(candidate.record.updatedAt) ?? Number.NEGATIVE_INFINITY;
    const previous =
      current === undefined ? Number.NEGATIVE_INFINITY : (timeOf(current.record.updatedAt) ?? Number.NEGATIVE_INFINITY);
    // Later in source order wins a tie: it was the last write.
    if (current === undefined || next >= previous) {
      best.set(candidate.record.sessionId, candidate);
    }
  }
  return [...best.values()].toSorted((a, b) => a.index - b.index).map(candidate => candidate.record);
};

type SessionKey = `${string}\u0000${string}`;
const keyOf = (launchTarget: string, sessionId: string): SessionKey => `${launchTarget}\u0000${sessionId}`;

/**
 * Handoff links from the lineage the records carry: each source's `handoffTo` entries first (they hold the tool-call
 * id), then each target's `handoffFrom`, merged per source and target so a link seen from both ends is one row that
 * keeps whatever mode and tool-call id either end had.
 */
const planLinks = (
  kept: readonly { readonly launchTarget: string; readonly record: TrackedSessionRecord }[],
): readonly PlannedLink[] => {
  const links = new Map<string, PlannedLink>();
  const add = (link: PlannedLink) => {
    const key = `${keyOf(link.from.launchTarget, link.from.sessionId)}\u0001${keyOf(link.to.launchTarget, link.to.sessionId)}`;
    const existing = links.get(key);
    links.set(
      key,
      existing === undefined
        ? link
        : {
            ...existing,
            handoffMode: existing.handoffMode ?? link.handoffMode,
            toolCallId: existing.toolCallId ?? link.toolCallId,
          },
    );
  };
  for (const { launchTarget, record } of kept) {
    for (const target of record.handoffTo ?? []) {
      add({
        from: { launchTarget, sessionId: record.sessionId },
        handoffMode: target.mode,
        to: { launchTarget: target.launchTarget, sessionId: target.sessionId },
        toolCallId: target.toolCallId ?? null,
      });
    }
  }
  for (const { launchTarget, record } of kept) {
    const { handoffFrom } = record;
    if (handoffFrom !== undefined) {
      add({
        from: { launchTarget: handoffFrom.launchTarget, sessionId: handoffFrom.sessionId },
        handoffMode: handoffFrom.mode,
        to: { launchTarget, sessionId: record.sessionId },
        toolCallId: handoffFrom.toolCallId ?? null,
      });
    }
  }
  return [...links.values()];
};

export const planLegacyImport = (documents: LegacyDocuments, newId: () => string): ImportPlan => {
  const { idByStoredPath, projects } = planProjects(documents.projects, newId);

  // Tracked sessions, per launch target.
  const kept = documents.targets.flatMap(target =>
    winnersOf(target.tracked).map(record => ({ launchTarget: target.launchTarget, record })),
  );
  const present = new Set(kept.map(({ launchTarget, record }) => keyOf(launchTarget, record.sessionId)));

  // Pins: source order, unmatched dropped, one per session.
  const pinOrdinal = new Map<SessionKey, number>();
  for (const target of documents.targets) {
    let next = 1;
    for (const pin of target.pinned.pinned) {
      const key = keyOf(target.launchTarget, pin.sessionId);
      if (present.has(key) && !pinOrdinal.has(key)) {
        pinOrdinal.set(key, next);
        next += 1;
      }
    }
  }

  // Workstreams: first in source order wins a session listed in several; members keep their order.
  const workstreams: PlannedWorkstream[] = [];
  const memberOf = new Map<SessionKey, { readonly ordinal: number; readonly workstreamId: string }>();
  const firstOfEachId = documents.workstreams.workstreams.filter(
    (item, index, all) => all.findIndex(other => other.id === item.id) === index,
  );
  for (const workstream of firstOfEachId) {
    workstreams.push({
      archived: workstream.archived,
      id: workstream.id,
      name: workstream.name,
      ordinal: workstreams.length + 1,
    });
    let next = 1;
    for (const session of workstream.sessions) {
      const key = keyOf(session.launchTarget, session.sessionId);
      if (present.has(key) && !memberOf.has(key)) {
        memberOf.set(key, { ordinal: next, workstreamId: workstream.id });
        next += 1;
      }
    }
  }

  const positionInGroup = new Map<string, number>();
  const sessions = kept.map(({ launchTarget, record }): PlannedSession => {
    const key = keyOf(launchTarget, record.sessionId);
    const projectId = projectIdOf(record, idByStoredPath);
    const group = keyOf(launchTarget, record.cwd);
    const ordinal = positionInGroup.get(group) ?? 0;
    positionInGroup.set(group, ordinal + 1);
    const member = memberOf.get(key);
    return {
      cwd: record.cwd,
      lastActivityAt: lastPromptAtOf(record) ?? null,
      launchTarget,
      ordinal,
      payload: record,
      pinOrdinal: pinOrdinal.get(key) ?? null,
      projectId: projectId ?? null,
      projectMembership: projectId === undefined ? 'unmatched_legacy' : 'project',
      sessionId: record.sessionId,
      workstreamId: member?.workstreamId ?? null,
      workstreamOrdinal: member?.ordinal ?? null,
    };
  });

  return { links: planLinks(kept), projects, sessions, workstreams };
};
