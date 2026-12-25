import { assert, describe, it } from '@effect/vitest';
import { listSessionsPayload } from '@lib/orchestration/harness/listSessionPages';

import { directoryProject } from './project.testing.ts';
import { rowInSessionListScope, scopeReadsProjects, sessionListScopeFromPaths } from './sessionListScope.ts';

describe('sessionListScope', () => {
  it('only the Projects scope lists every Project; vscode scopes never do', () => {
    assert.isTrue(scopeReadsProjects({ _tag: 'Projects' }));
    assert.isFalse(scopeReadsProjects({ _tag: 'Cwd', cwd: '/a' }));
    assert.isFalse(scopeReadsProjects({ _tag: 'Skip' }));
  });

  it('sessionListScopeFromPaths maps empty to Skip and first path to Cwd', () => {
    assert.deepStrictEqual(sessionListScopeFromPaths([]), { _tag: 'Skip' });
    assert.deepStrictEqual(sessionListScopeFromPaths(['/a', '/b']), { _tag: 'Cwd', cwd: '/a' });
  });

  it('rowInSessionListScope: desktop lists rows of its ready Projects by the stored projectId', () => {
    const app = directoryProject('/a');
    const other = directoryProject('/a', { additionalDirectories: ['/lib'] });
    const scope = { _tag: 'Projects' } as const;
    assert.isTrue(rowInSessionListScope(scope, [app], {}, { projectId: app.id }));
    // Another Project at the same cwd is not this one: membership is the Project, not the path.
    assert.isFalse(rowInSessionListScope(scope, [app], {}, { projectId: other.id }));
    assert.isFalse(rowInSessionListScope(scope, [app], {}, {}));
  });

  it('rowInSessionListScope: VS Code lists the rows of its window Project, and no other Project at the same cwd', () => {
    const window = directoryProject('/ws');
    const scope = { _tag: 'Cwd', cwd: '/ws' } as const;
    assert.isTrue(rowInSessionListScope(scope, [], {}, { projectId: window.id }, window.id));
    assert.isFalse(rowInSessionListScope(scope, [], {}, { projectId: 'other' }, window.id));
    assert.isFalse(rowInSessionListScope(scope, [], {}, { projectId: window.id }, undefined));
    assert.isFalse(rowInSessionListScope({ _tag: 'Skip' }, [], {}, { projectId: window.id }, window.id));
  });

  it('listSessionsPayload sends the AIR meta only to sessionIndex launch targets', () => {
    const air = {
      _meta: { jetbrains: { air: { list: { archived: 'all' as const, limit: 100 }, version: 1 as const } } },
    };
    assert.deepStrictEqual(listSessionsPayload('claude-agent-acp', '/ws'), { ...air, cwd: '/ws' });
    assert.deepStrictEqual(listSessionsPayload('codex-acp', '/ws'), { ...air, cwd: '/ws' });
    assert.deepStrictEqual(listSessionsPayload('cursor-acp', '/ws'), { cwd: '/ws' });
    assert.deepStrictEqual(listSessionsPayload('antigravity-acp', '/ws'), { cwd: '/ws' });
  });
});
