// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ImageLightbox } from './ImageLightbox.tsx';

afterEach(cleanup);

describe('ImageLightbox', () => {
  it('shows one image with zoom controls and a single Close action', () => {
    const onClose = vi.fn();
    render(<ImageLightbox name="pic" onClose={onClose} open src="data:image/png;base64,AAAA" />);
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('img').getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toBeDefined();
    expect(screen.getAllByRole('button')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('is named by the image name, falling back to "Image preview", and closes on Escape', () => {
    const onClose = vi.fn();
    const { rerender } = render(<ImageLightbox name="pic" onClose={onClose} open src="data:image/png;base64,AAAA" />);
    expect(screen.getByRole('dialog', { name: 'pic' })).toBeDefined();
    rerender(<ImageLightbox onClose={onClose} open src="data:image/png;base64,AAAA" />);
    expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeDefined();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
