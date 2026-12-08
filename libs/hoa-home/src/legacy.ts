/**
 * The legacy JSON document shapes, for the hub's first-start import only (removed with it, #594). Only the schemas: the
 * mutating stores that wrote these files are gone, and the package index is not imported here so the hub bundles this
 * alone.
 */
export { type LaunchTarget, LaunchTargetSchema } from './LaunchTarget.ts';
export {
  HandoffLinkSchema,
  TrackedSessionRecordSchema,
  type TrackedSessionRecord,
  TrackedSessionsDocumentJsonString,
  TrackedSessionsDocumentSchema,
  type TrackedSessionsDocument,
} from './TrackedSessionsDocument.ts';
export {
  type PinnedSession,
  PinnedSessionSchema,
  type PinnedSessionsDocument,
  PinnedSessionsDocumentJsonString,
  PinnedSessionsDocumentSchema,
} from './PinnedSessionsDocument.ts';
export { type ProjectsDocument, ProjectsDocumentJsonString, ProjectsDocumentSchema } from './ProjectsDocument.ts';
export {
  type Workstream,
  WorkstreamSchema,
  type WorkstreamSession,
  WorkstreamSessionSchema,
  type WorkstreamsDocument,
  WorkstreamsDocumentJsonString,
  WorkstreamsDocumentSchema,
} from './WorkstreamsDocument.ts';
