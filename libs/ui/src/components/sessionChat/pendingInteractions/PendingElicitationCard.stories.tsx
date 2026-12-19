import { PendingElicitationCard } from './PendingElicitationCard.tsx';
import { ELICITATION_SECTIONS } from './pendingInteractionScenarios.ts';

const meta = { title: 'Components/PendingElicitationCard' };
export default meta;

const noop = () => undefined;

export const Scenarios = () => (
  <div className="flex max-w-xl flex-col gap-6">
    {ELICITATION_SECTIONS.flatMap(section =>
      section.scenarios.map(scenario => (
        <div key={`${section.title}-${scenario.title}`}>
          <p className="mb-1 text-xs text-muted-foreground">
            {section.title}: {scenario.title}
          </p>
          <PendingElicitationCard
            agentTitle="Claude"
            onAccept={noop}
            onCancel={noop}
            onDecline={noop}
            request={scenario.request}
          />
        </div>
      )),
    )}
  </div>
);
