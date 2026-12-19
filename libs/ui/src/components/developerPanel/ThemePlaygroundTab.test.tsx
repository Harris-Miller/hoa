// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ThemePlaygroundTab } from './ThemePlaygroundTab.tsx';

afterEach(cleanup);

describe('ThemePlaygroundTab', () => {
  it('keeps selected and default list-row specimens with secondary line and icons', () => {
    render(<ThemePlaygroundTab />);
    const list = screen.getByTestId('list-specimen');
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute('data-selected')).toBe('true');
    expect(rows[0]?.getAttribute('aria-current')).toBe('true');
    expect(within(rows[0]).getByText('Secondary line')).toBeTruthy();
    expect(rows[0]?.querySelector('svg')).not.toBeNull();
    expect(rows[1]?.getAttribute('data-selected')).toBeNull();
    expect(within(rows[1]).queryByText('Secondary line')).toBeNull();
    expect(rows[1]?.querySelector('svg')).not.toBeNull();
  });

  it('switches tabs on click and marks the selected tab', () => {
    render(<ThemePlaygroundTab />);
    expect(screen.getByText('Active tab: rpc')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Session State' }));
    expect(screen.getByText('Active tab: session')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Playground' }));
    expect(screen.getByText('Active tab: playground')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Playground' }).getAttribute('aria-selected')).toBe('true');
  });

  it('opens the dialog and closes it with Cancel and Escape', async () => {
    render(<ThemePlaygroundTab />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('opens the menu and closes it when an item is chosen', async () => {
    render(<ThemePlaygroundTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    const item = await screen.findByRole('menuitem', { name: 'Menu item one' });
    fireEvent.click(item);
    await waitFor(() => {
      expect(screen.queryByRole('menuitem', { name: 'Menu item one' })).toBeNull();
    });
  });

  it('changes the select value from the listbox', async () => {
    render(<ThemePlaygroundTab />);
    const trigger = screen.getByRole('combobox');
    expect(trigger.textContent).toContain('All');
    fireEvent.click(trigger);
    const option = await screen.findByRole('option', { name: 'Claude' });
    option.focus();
    fireEvent.keyDown(option, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('combobox').textContent).toContain('Claude');
    });
  });
});
