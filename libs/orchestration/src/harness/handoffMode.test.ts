import { assert, describe, it } from '@effect/vitest';

import { buildPlanSeedPrompt, DEFAULT_SEED_TEXT, HANDOFF_CONTENT_GUIDANCE } from './handoffDocument.ts';
import {
  effectiveSeedText,
  effectiveSourceGuidance,
  HANDOFF_MODE_DEFINITIONS,
  withHandoffModeOverride,
} from './handoffMode.ts';

describe('User settings Handoff mode overrides', () => {
  it('fall back to the built-in defaults when unset or blank', () => {
    assert.strictEqual(effectiveSeedText({}, 'continue'), DEFAULT_SEED_TEXT);
    assert.strictEqual(effectiveSourceGuidance({}, 'continue'), HANDOFF_CONTENT_GUIDANCE);
    assert.strictEqual(
      effectiveSeedText({ handoffModes: { continue: { seedText: '  ' } } }, 'continue'),
      DEFAULT_SEED_TEXT,
    );
  });

  it('apply per mode and leave the other modes alone', () => {
    const settings = withHandoffModeOverride({}, 'fresh_start', { seedText: 'Go.', sourceGuidance: 'G' });
    assert.strictEqual(effectiveSeedText(settings, 'fresh_start'), 'Go.');
    assert.strictEqual(effectiveSourceGuidance(settings, 'fresh_start'), 'G');
    assert.strictEqual(effectiveSeedText(settings, 'continue'), DEFAULT_SEED_TEXT);
  });

  it('Implement plan has no source guidance, even when one is stored', () => {
    const settings = withHandoffModeOverride({}, 'implement_plan', { sourceGuidance: 'x' });
    assert.isUndefined(effectiveSourceGuidance(settings, 'implement_plan'));
    assert.isUndefined(HANDOFF_MODE_DEFINITIONS.implement_plan.sourceGuidance);
  });

  it('reset drops the override and the empty entries, keeping other settings', () => {
    const set = withHandoffModeOverride({ showArchived: true }, 'continue', { seedText: 'a' });
    const reset = withHandoffModeOverride(set, 'continue', { seedText: undefined, sourceGuidance: undefined });
    assert.deepStrictEqual(reset, { showArchived: true });
  });
});

describe('Implement plan prompt', () => {
  it('always begins with the plan file and closes with the seed, once', () => {
    const seed = HANDOFF_MODE_DEFINITIONS.implement_plan.seedText;
    assert.strictEqual(buildPlanSeedPrompt(' /p/a.md ', seed), `Implement /p/a.md\n\n${seed}`);
    assert.strictEqual(buildPlanSeedPrompt('/p/a.md', '  '), 'Implement /p/a.md');
    assert.strictEqual(seed.includes('Implement'), false);
  });
});
