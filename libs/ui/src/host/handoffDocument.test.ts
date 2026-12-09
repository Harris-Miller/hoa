import { assert, describe, it } from '@effect/vitest';

import {
  buildSourceHandoffPrompt,
  buildTargetHandoffSeedPrompt,
  HANDOFF_FIXED_SUFFIX,
  SOURCE_HANDOFF_PROMPT,
} from './handoffDocument.ts';

describe('source handoff prompt', () => {
  it('describes every field and which are required', () => {
    for (const name of ['goal', 'currentState', 'nextSteps', 'decisions', 'openQuestions', 'artifacts', 'notes']) {
      assert.include(SOURCE_HANDOFF_PROMPT, `\`${name}\``);
    }
    assert.include(SOURCE_HANDOFF_PROMPT, '`goal` (required)');
  });

  it('asks for named suggested skills and their reasons, without naming an agent tool', () => {
    assert.include(SOURCE_HANDOFF_PROMPT, 'suggested skills');
    assert.include(SOURCE_HANDOFF_PROMPT, 'why');
    assert.include(SOURCE_HANDOFF_PROMPT, 'Omit the section when no skill applies');
    assert.notInclude(SOURCE_HANDOFF_PROMPT, 'Skill tool');
  });

  it('always ends with the fixed submit and redaction instructions, whatever the guidance', () => {
    const prompt = buildSourceHandoffPrompt('Custom guidance.');
    assert.isTrue(prompt.startsWith('Custom guidance.'));
    assert.isTrue(prompt.endsWith(HANDOFF_FIXED_SUFFIX));
    assert.include(prompt, '`submit_handoff` tool');
    assert.include(prompt, 'Redact any sensitive information');
  });

  it('wraps the document for the target', () => {
    assert.include(buildTargetHandoffSeedPrompt('the plan'), '<handoff>\nthe plan\n</handoff>');
  });
});
