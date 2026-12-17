// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Layers, Settings } from 'lucide-react';
import { afterEach } from 'vitest';

import { PageNavRail } from './PageNavRail.tsx';

afterEach(cleanup);

describe('PageNavRail', () => {
  it('selects the clicked page or settings item and shows the footer', () => {
    const selected: string[] = [];
    render(
      <PageNavRail
        bottom={[{ active: false, icon: Settings, label: 'Settings', onSelect: () => selected.push('settings') }]}
        footer={<span>Footer</span>}
        items={[
          { active: true, icon: Layers, label: 'Workstreams Page', onSelect: () => selected.push('workstreams') },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Workstreams Page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    assert.deepStrictEqual(selected, ['workstreams', 'settings']);
    assert.isNotNull(screen.queryByText('Footer'));
  });
});
