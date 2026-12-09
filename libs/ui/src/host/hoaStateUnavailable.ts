import { Schema } from 'effect';

/** The hub is not connected, so HOA state (`what`: Projects, Workstreams) cannot change; the blocking screen says why. */
export class HoaStateUnavailable extends Schema.TaggedError<HoaStateUnavailable>()('HoaStateUnavailable', {
  message: Schema.String,
}) {
  static for(what: string): HoaStateUnavailable {
    return new HoaStateUnavailable({ message: `HOA state is unavailable; ${what} cannot be changed right now.` });
  }
}
