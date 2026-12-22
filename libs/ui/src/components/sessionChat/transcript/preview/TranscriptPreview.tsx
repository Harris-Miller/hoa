/**
 * Story-only transcript preview: renders the production `ChatTranscript` against synthetic fixtures in an isolated atom
 * registry, so every Chat item kind and view state can be inspected in Storybook without a live agent. Nothing in the app
 * imports this file, so it never reaches the production bundle.
 *
 * Isolation: the registry is private, but the transcript's actions (activation retry, resend, sign-in, permission
 * response, cancel, links, image open, copy) run on the bound Host runtime, which a registry cannot swap. So
 * `blockHostActions` swallows every click (and Enter / Space keypress) on an action control in the React capture phase,
 * before any handler runs; only plain disclosure toggles and the step toolbar work. The toolbar states this read-only
 * limit (`READ_ONLY_NOTE`).
 */
import { RegistryContext } from '@effect/atom-react';
import type { AtomRegistry } from 'effect/reactivity';
import { useEffect, useMemo, useState } from 'react';
import type { FC, SyntheticEvent } from 'react';

import { Button } from '#ui/button';

import type { ChatMarkdownRenderer } from '../../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { SessionChatSurfaceProvider } from '../../useSessionChatSurface.tsx';
import { ThoughtAnalyticsEnabledContext } from '../chatItems/AgentThoughtView.tsx';
import { ChatTranscript } from '../ChatTranscript.tsx';
import {
  applyPreviewScenario,
  EMPTY_PREVIEW_STATES,
  makePreviewRegistry,
  previewStateAt,
} from './transcriptPreviewScenarios.ts';
import type { PreviewScenario, PreviewState, PreviewStepControl } from './transcriptPreviewScenarios.ts';

const STEP_CONTROLS: readonly { readonly control: PreviewStepControl; readonly label: string }[] = [
  { control: 'start', label: 'Start' },
  { control: 'previous', label: 'Previous' },
  { control: 'next', label: 'Next' },
  { control: 'end', label: 'End' },
];

/** Preview-only: errors from fixture interactions (a lineage link to a session that does not exist) are inert. */
const ignoreClientError = (): void => undefined;

const READ_ONLY_NOTE =
  'Read-only preview: only expand / collapse works. Retry, resend, sign-in, permission and cancel actions, links, images and subagents are disabled.';

const INTERACTIVE =
  'a, button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="tab"], [role="option"], [tabindex]:not([tabindex="-1"])';

/** A plain disclosure: a button that only toggles `aria-expanded`, not a menu / popup trigger or a link. */
const isDisclosureToggle = (control: Element): boolean =>
  control.hasAttribute('aria-expanded') &&
  !control.hasAttribute('aria-haspopup') &&
  !control.hasAttribute('href') &&
  control.matches('button, [role="button"], summary');

/**
 * Capture-phase guard. Allows a click only when the whole path from the target up to the wrapper contains exactly one
 * interactive element and it is a plain disclosure toggle. An action control nested inside a toggle (or around it) puts a
 * second interactive element on the path, so it is blocked even though an ancestor is a toggle.
 */
export const blockHostActions = (event: SyntheticEvent): void => {
  const { currentTarget, target } = event;
  // Keyboard activation (Enter / Space) is judged like a click; every other key (Tab, arrows, typing) is left alone.
  if (event.type === 'keydown' && !('key' in event && (event.key === 'Enter' || event.key === ' '))) {
    return;
  }
  if (!(target instanceof Element) || !(currentTarget instanceof Element)) {
    return;
  }
  const toolbar = target.closest('[role="toolbar"]');
  if (toolbar !== null && currentTarget.contains(toolbar)) {
    return;
  }
  let interactive = 0;
  let allDisclosure = true;
  for (let node: Element | null = target; node !== null && node !== currentTarget; node = node.parentElement) {
    if (node.matches(INTERACTIVE)) {
      interactive += 1;
      allDisclosure &&= isDisclosureToggle(node);
    }
  }
  if (interactive === 0 || (interactive === 1 && allDisclosure)) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
};

/** One production `ChatTranscript` on a registry of its own, kept in step with `state`. */
const PreviewTranscript: FC<{ readonly state: PreviewState; readonly renderer?: ChatMarkdownRenderer }> = ({
  state,
  renderer,
}) => {
  const [registry, setRegistry] = useState<AtomRegistry.AtomRegistry | undefined>(undefined);

  useEffect(() => {
    const next = makePreviewRegistry(renderer);
    // oxlint-disable-next-line react-hooks/set-state-in-effect, react/set-state-in-effect -- the registry is an external resource: created on mount, disposed on unmount (StrictMode-safe)
    setRegistry(next);
    return () => {
      next.dispose();
    };
  }, [renderer]);

  useEffect(() => {
    if (registry !== undefined) {
      applyPreviewScenario(registry, state);
    }
  }, [registry, state]);

  return registry === undefined ? null : (
    <RegistryContext.Provider value={registry}>
      <SessionChatSurfaceProvider onClientError={ignoreClientError}>
        <ThoughtAnalyticsEnabledContext.Provider value={false}>
          <ChatTranscript />
        </ThoughtAnalyticsEnabledContext.Provider>
      </SessionChatSurfaceProvider>
    </RegistryContext.Provider>
  );
};

/** One scenario, revealed one Chat item at a time through the Start / Previous / Next / End controls. */
export const TranscriptPreview: FC<{
  readonly scenario: PreviewScenario;
  readonly renderer?: ChatMarkdownRenderer;
}> = ({ scenario, renderer }) => {
  // Built once per mount so a timestamp (a turn in flight) is fresh when the story opens.
  const items = useMemo(() => scenario.items(), [scenario]);
  const total = items.length;
  const [step, setStep] = useState(total);
  const state = useMemo(() => previewStateAt(scenario, items, step), [scenario, items, step]);

  const move = (control: PreviewStepControl): void => {
    const targets = { end: total, next: Math.min(total, step + 1), previous: Math.max(1, step - 1), start: 1 };
    setStep(targets[control]);
  };

  return (
    <div
      className="flex h-screen min-h-0 flex-col"
      data-testid="transcript-preview"
      onAuxClickCapture={blockHostActions}
      onClickCapture={blockHostActions}
      onKeyDownCapture={blockHostActions}
      onSubmitCapture={blockHostActions}
    >
      <div className="flex shrink-0 flex-wrap gap-1 border-b p-1">
        <div className="flex basis-full items-center gap-1" role="toolbar" aria-label="Step through the transcript">
          {STEP_CONTROLS.map(({ control, label }) => (
            <Button
              disabled={control === 'start' || control === 'previous' ? step <= 1 : step >= total}
              key={control}
              onClick={() => {
                move(control);
              }}
              size="sm"
              variant="outline"
            >
              {label}
            </Button>
          ))}
          <span className="ms-1 text-xs text-muted-foreground tabular-nums" data-testid="transcript-preview-step">
            Item {step} of {total}
          </span>
        </div>
        <p className="basis-full text-xs text-muted-foreground" data-testid="transcript-preview-note">
          {READ_ONLY_NOTE}
        </p>
      </div>
      <PreviewTranscript state={state} renderer={renderer} />
    </div>
  );
};

/** Every empty-transcript state, shown together. */
export const EmptyStatesPreview: FC = () => (
  <div
    className="flex h-screen min-h-0 flex-col"
    data-testid="transcript-preview"
    onAuxClickCapture={blockHostActions}
    onClickCapture={blockHostActions}
    onKeyDownCapture={blockHostActions}
    onSubmitCapture={blockHostActions}
  >
    <p className="shrink-0 border-b p-1 text-xs text-muted-foreground" data-testid="transcript-preview-note">
      {READ_ONLY_NOTE}
    </p>
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2">
      {EMPTY_PREVIEW_STATES.map(empty => (
        <section aria-label={empty.label} className="flex h-72 shrink-0 flex-col rounded-md border" key={empty.label}>
          <h3 className="shrink-0 border-b px-2 py-1 text-xs font-medium text-muted-foreground">{empty.label}</h3>
          <div className="flex min-h-0 flex-1 flex-col">
            <PreviewTranscript state={empty} />
          </div>
        </section>
      ))}
    </div>
  </div>
);
