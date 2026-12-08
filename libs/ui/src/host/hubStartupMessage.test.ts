import { assert, describe, it } from '@effect/vitest';
import { StartupCode } from '@lib/hub/protocol';

import { startupMessage } from './hubStartupMessage.ts';

const codes = StartupCode.literals;

describe('startupMessage', () => {
  it('says something specific for every startup code', () => {
    const messages = codes.map(code => startupMessage(code));
    assert.isTrue(messages.every(message => message.length > 0));
    // Distinct codes that call for different actions never share a message.
    assert.strictEqual(new Set(messages).size, codes.length);
  });

  it('only database-damaged and database-missing-backup-exists send the user to restore a backup', () => {
    for (const code of codes) {
      const restores = /Restore .*backup|recovery steps/u.test(startupMessage(code));
      assert.strictEqual(
        restores,
        code === 'database-damaged' || code === 'database-missing-backup-exists',
        `${code}: ${startupMessage(code)}`,
      );
    }
  });

  it('links the recovery guide where it sends the user to restore a backup', () => {
    for (const code of ['database-damaged', 'database-missing-backup-exists'] as const) {
      assert.include(startupMessage(code), 'https://harris-miller.github.io/hoa/guide/recover-state');
    }
  });

  it('points at permissions for an unwritable home and says an unknown failure is not known damage', () => {
    assert.include(startupMessage('home-unwritable'), 'permissions');
    assert.include(startupMessage('database-unavailable'), 'not known to be damaged');
  });

  it('identifies the damaged branch database without suggesting a production restore', () => {
    const message = startupMessage('database-damaged', 'hoa-feature-12345678.sqlite');
    assert.include(message, '~/.hoa/hoa-feature-12345678.sqlite');
    assert.include(message, 'not automatically backed up');
    assert.notInclude(message, 'hoa.backup.sqlite');
    assert.notInclude(message, '~/.hoa/hoa.sqlite');
  });
});
