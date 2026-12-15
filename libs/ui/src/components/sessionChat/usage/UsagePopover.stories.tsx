import { UsageCard } from './UsageCard.tsx';
import { UsagePopover } from './UsagePopover.tsx';

const meta = { title: 'Session Chat/Usage' };
export default meta;

const at = (used: number, cost?: { amount: number; currency: string }) => ({
  ...(cost === undefined ? {} : { cost }),
  size: 200_000,
  used,
});

export const Cards = () => (
  <div className="flex w-64 flex-col gap-4">
    <UsageCard usage={at(40_000)} />
    <UsageCard usage={at(160_000)} />
    <UsageCard usage={at(190_000, { amount: 1.23, currency: 'USD' })} />
  </div>
);

export const Triggers = () => (
  <div className="flex gap-2">
    <UsagePopover usage={at(40_000)} />
    <UsagePopover usage={at(160_000)} />
    <UsagePopover usage={at(190_000)} />
  </div>
);
