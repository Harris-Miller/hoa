import { EmptyStatesPreview, TranscriptPreview } from './TranscriptPreview.tsx';
import { PREVIEW_SCENARIOS } from './transcriptPreviewScenarios.ts';

const meta = { parameters: { layout: 'fullscreen' }, title: 'Chat/Transcript preview' };
export default meta;

const scenario = (id: (typeof PREVIEW_SCENARIOS)[number]['id']) => {
  const found = PREVIEW_SCENARIOS.find(candidate => candidate.id === id);
  if (found === undefined) {
    throw new Error(`Unknown preview scenario ${id}`);
  }
  return found;
};

export const Showcase = () => <TranscriptPreview scenario={scenario('showcase')} />;
export const Markdown = () => (
  <div className="grid grid-cols-2">
    <section className="min-w-0" aria-label="react-markdown">
      <h2>react-markdown</h2>
      <TranscriptPreview scenario={scenario('markdown')} renderer="default" />
    </section>
    <section className="min-w-0" aria-label="TanStack Markdown">
      <h2>TanStack Markdown</h2>
      <TranscriptPreview scenario={scenario('markdown')} renderer="tanstack" />
    </section>
  </div>
);
export const TurnInFlight = () => <TranscriptPreview scenario={scenario('in-flight')} />;
export const PendingPermission = () => <TranscriptPreview scenario={scenario('permission')} />;
export const EmptyStates = () => <EmptyStatesPreview />;
