/** Test helpers for packages that render @lib/ui state (the desktop component tests): a fake Host, the in-memory Hub store, atom-fn runner. */
export { mockHostLayer } from './atoms/mockHostLayer.testing.ts';
export { seedHub } from './atoms/hubProjects.testing.ts';
export { runAtomFn } from './atoms/runAtomFn.testing.ts';
export { makeRecordingAnalytics, summarize } from './analytics/recordingAnalytics.testing.ts';
