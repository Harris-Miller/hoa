import { assert, describe, it } from '@effect/vitest';

import { commandSourceOf } from './commandSource.ts';

describe('commandSourceOf', () => {
  it('reads Claude Code (user) and (project) description suffixes as Global and Project', () => {
    assert.deepStrictEqual(commandSourceOf({ description: 'Terse mode. (user)', isSkill: false, name: 'caveman' }), {
      kind: 'global',
    });
    assert.deepStrictEqual(commandSourceOf({ description: 'Review changes. (project)', isSkill: false, name: 'tdd' }), {
      kind: 'project',
    });
  });

  it('ignores any other trailing parenthetical', () => {
    assert.deepStrictEqual(
      commandSourceOf({ description: 'Toggle fast mode (Opus 5)', isSkill: false, name: 'fast' }),
      {
        kind: 'builtin',
      },
    );
    assert.deepStrictEqual(
      commandSourceOf({ description: 'Run a workflow (dynamic workflow)', isSkill: false, name: 'deep-research' }),
      { kind: 'builtin' },
    );
  });

  it('treats a command with no marker that is not a skill as Built-in', () => {
    assert.deepStrictEqual(commandSourceOf({ description: 'Free up context', isSkill: false, name: 'compact' }), {
      kind: 'builtin',
    });
    assert.deepStrictEqual(commandSourceOf({ isSkill: false, name: 'plan' }), { kind: 'builtin' });
  });

  it('reads a `plugin:name` command as a Plugin named by its prefix, with or without a leading $', () => {
    assert.deepStrictEqual(commandSourceOf({ isSkill: true, name: '$browser:control-in-app-browser' }), {
      kind: 'plugin',
      plugin: 'browser',
    });
    assert.deepStrictEqual(commandSourceOf({ isSkill: false, name: 'superpowers:brainstorming' }), {
      kind: 'plugin',
      plugin: 'superpowers',
    });
  });

  it('reads a subdirectory command `dir:name` with a (project:dir) / (user:dir) suffix as Project / Global, not a Plugin', () => {
    assert.deepStrictEqual(
      commandSourceOf({ description: 'Run tests (project:frontend)', isSkill: false, name: 'frontend:test' }),
      { kind: 'project' },
    );
    assert.deepStrictEqual(commandSourceOf({ description: 'Mine (user:tools)', isSkill: false, name: 'tools:fmt' }), {
      kind: 'global',
    });
  });

  it('puts a skill with no marker (Codex $name) in Other, since its source is not sent', () => {
    assert.deepStrictEqual(commandSourceOf({ description: 'Terse mode.', isSkill: true, name: '$caveman' }), {
      kind: 'other',
    });
  });
});
