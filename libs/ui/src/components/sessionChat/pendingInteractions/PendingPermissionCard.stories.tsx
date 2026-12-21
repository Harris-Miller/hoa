import { PERMISSION_SCENARIOS } from './pendingInteractionScenarios.ts';
import { PendingPermissionCard } from './PendingPermissionCard.tsx';
import { WaitingCount } from './WaitingCount.tsx';

const meta = { title: 'Components/PendingPermissionCard' };
export default meta;

export const Variations = () => (
  <div className="flex max-w-xl flex-col gap-4">
    {PERMISSION_SCENARIOS.map(scenario => (
      <div key={scenario.title}>
        <p className="mb-1 text-xs text-muted-foreground">{scenario.title}</p>
        <PendingPermissionCard agentTitle="Claude" onSelect={() => undefined} request={scenario.request} />
      </div>
    ))}
  </div>
);

export const WithWaitingCount = () => (
  <div className="max-w-xl">
    <WaitingCount count={2} />
    <PendingPermissionCard agentTitle="Claude" onSelect={() => undefined} request={PERMISSION_SCENARIOS[0].request} />
  </div>
);
