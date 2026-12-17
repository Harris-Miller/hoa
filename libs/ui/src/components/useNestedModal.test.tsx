// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach } from 'vitest';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogTitle } from '#ui/dialog';

import { useNestedModal } from './useNestedModal.ts';

afterEach(cleanup);

/** The opener is deliberately not the first tabbable, so default initial focus cannot satisfy the assertion. */
const Harness = () => {
  const nested = useNestedModal();
  return (
    <>
      <Dialog open={!nested.hidden}>
        <DialogContent initialFocus={nested.initialFocus}>
          <DialogTitle>Parent</DialogTitle>
          <Button type="button">First tabbable</Button>
          <Button
            onClick={() => {
              nested.show('nested');
            }}
            ref={nested.opener('nested')}
            type="button"
          >
            Open nested
          </Button>
        </DialogContent>
      </Dialog>
      {nested.hidden ? (
        <Button onClick={nested.hide} type="button">
          Close nested
        </Button>
      ) : null}
    </>
  );
};

describe('useNestedModal', () => {
  it.effect('returns focus to the opener, not the first tabbable, when the nested modal closes', () =>
    Effect.gen(function* () {
      render(<Harness />);
      const open = yield* Effect.promise(() => screen.findByRole('button', { name: 'Open nested' }));
      open.focus();
      fireEvent.click(open);
      fireEvent.click(yield* Effect.promise(() => screen.findByRole('button', { name: 'Close nested' })));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(document.activeElement, screen.getByRole('button', { name: 'Open nested' }));
        }),
      );
    }),
  );
});
