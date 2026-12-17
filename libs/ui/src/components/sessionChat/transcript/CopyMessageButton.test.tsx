// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { CopyMessageButton } = await import('./CopyMessageButton.tsx');

afterEach(cleanup);

describe('CopyMessageButton', () => {
  it('confirms the copy through the host clipboard', async () => {
    let text = 'first';
    render(<CopyMessageButton getText={() => text} />);
    text = 'streamed later';
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));
    await waitFor(() => {
      assert.isNotNull(screen.queryByRole('button', { name: 'Copied' }));
    });
  });
});
