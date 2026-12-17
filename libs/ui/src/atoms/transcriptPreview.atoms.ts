import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';

import { transcriptPreviewScenarioSelected, transcriptPreviewStepped } from '../analytics/catalog.ts';
import { trackEvent } from '../analytics/trackEvent.ts';
import type {
  PreviewScenarioId,
  PreviewStepControl,
} from '../components/developerPanel/transcriptPreview/transcriptPreviewScenarios.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';

export const createTranscriptPreviewAtoms = ({ atomRuntime }: Pick<HostRuntimeBag, 'atomRuntime'>) => {
  /** Developer panel Transcript preview: a scenario was selected. The view state itself lives in the tab. */
  const selectPreviewScenarioAtomFn = atomRuntime
    .fn((scenario: PreviewScenarioId) =>
      Effect.void.pipe(
        trackEvent(transcriptPreviewScenarioSelected(scenario)),
        Effect.withSpan('selectPreviewScenarioAtomFn', { attributes: { scenario }, root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  /** Developer panel Transcript preview: a step control was used. The position itself lives in the tab. */
  const stepPreviewAtomFn = atomRuntime
    .fn((control: PreviewStepControl) =>
      Effect.void.pipe(
        trackEvent(transcriptPreviewStepped(control)),
        Effect.withSpan('stepPreviewAtomFn', { attributes: { control }, root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  return { selectPreviewScenarioAtomFn, stepPreviewAtomFn };
};
