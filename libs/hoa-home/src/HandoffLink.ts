import { Schema } from 'effect';

import { HANDOFF_MODES } from './UserSettings.ts';

/** One end of a **Handoff lineage** link: the other session and the Handoff mode that created the target. */
export const HandoffLinkSchema = Schema.Struct({
  launchTarget: Schema.String,
  mode: Schema.Literals(HANDOFF_MODES),
  sessionId: Schema.String,
  /** Source side only: the `submit_handoff` tool call whose "Handed off" marker this target was created from. */
  toolCallId: Schema.optionalKey(Schema.String),
});
