import { assert, it } from '@effect/vitest';

import { HUB_TOOL_NAMES } from './protocol.ts';
import { HubToolkit } from './tools.ts';

it('declares exactly the tools the protocol names', () => {
  assert.deepStrictEqual(Object.keys(HubToolkit.tools).toSorted(), [...HUB_TOOL_NAMES].toSorted());
});
