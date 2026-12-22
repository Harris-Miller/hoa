// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, beforeEach, vi } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { StreamingTranscriptPreview } = await import('./StreamingTranscriptPreview.tsx');
const { streamScript } = await import('./streamingPreviewScripts.ts');

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const outer = AtomRegistry.make();

const mount = (id: Parameters<typeof streamScript>[0]) =>
  render(
    <RegistryContext.Provider value={outer}>
      <StreamingTranscriptPreview script={streamScript(id)} />
    </RegistryContext.Provider>,
  );

const press = (name: string) => {
  act(() => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
  // Past the streaming window: text held for it is published.
  act(() => {
    vi.advanceTimersByTime(200);
  });
};

const transcript = () => {
  // Open every collapsed Work region, as a developer would to inspect them.
  for (let pass = 0; pass < 4; pass += 1) {
    act(() => {
      for (const button of screen
        .getByTestId('chat-transcript-scroll')
        .querySelectorAll<HTMLElement>('button[aria-expanded="false"]')) {
        button.click();
      }
    });
  }
  return screen.getByTestId('chat-transcript-scroll').textContent;
};

const step = () => screen.getByTestId('streaming-preview-step').textContent;

it('steps through the turn, showing each group and the text it streamed', () => {
  mount('turn');
  assert.include(step(), 'Step 0 of 7');
  press('Next');
  assert.include(step(), 'Step 1 of 7: A thought streams');
  assert.include(screen.getByTestId('streaming-preview-events').textContent, 'thought chunk "Let me "');
  press('Next');
  press('Next');
  // The open code fence is not closed yet: the text so far is on screen, not lost.
  assert.include(transcript(), 'turbo run build');
  press('Next');
  press('Next');
  press('Next');
  const text = transcript();
  assert.isBelow(text.indexOf('Run pnpm build'), text.indexOf('The build passed.'));
  assert.isFalse(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled);
  press('Next');
  assert.include(step(), 'Step 7 of 7: The turn completes');
  assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled);
});

it('Back and Reset replay the script to the chosen step', () => {
  mount('turn');
  for (let i = 0; i < 4; i += 1) {
    press('Next');
  }
  assert.include(transcript(), 'That is the first part.');
  press('Back');
  assert.include(step(), 'Step 3 of 7');
  assert.notInclude(transcript(), 'That is the first part.');
  assert.include(transcript(), 'turbo run build');
  press('Reset');
  assert.include(step(), 'Step 0 of 7');
  assert.notInclude(transcript(), 'turbo run build');
});

it('cancelling mid-stream keeps the streamed text', () => {
  mount('cancelled');
  for (let i = 0; i < 4; i += 1) {
    press('Next');
  }
  assert.include(step(), 'Step 4 of 4: The user cancels mid-stream');
  assert.include(transcript(), 'turbo run build');
});

it('a permission request shows after the text, clears when answered, then the turn completes', () => {
  mount('permission');
  for (let i = 0; i < 7; i += 1) {
    press('Next');
  }
  assert.include(transcript(), 'The build passed.');
  assert.include(step(), 'Step 7 of 9: A permission request arrives');
  assert.isNotNull(screen.queryByText('Run `rm -rf build`'));
  press('Next');
  assert.include(step(), 'Step 8 of 9: The user allows it');
  assert.isNull(screen.queryByText('Run `rm -rf build`'));
  press('Next');
  assert.include(step(), 'Step 9 of 9: The turn completes');
  assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled);
  assert.include(transcript(), 'The build passed.');
});

it('Play advances on its own timer and Pause stops it', () => {
  mount('turn');
  press('Play');
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  assert.include(step(), 'Step 1 of 7');
  press('Pause');
  act(() => {
    vi.advanceTimersByTime(5000);
  });
  assert.include(step(), 'Step 1 of 7');
});

it('the long-history variant starts with 201 items before any group', () => {
  mount('long-history');
  assert.include(step(), 'Step 0 of 41');
  press('Next');
  assert.include(transcript(), 'Section 0');
});
