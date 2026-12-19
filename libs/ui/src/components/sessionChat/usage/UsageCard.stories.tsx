import { UsageCard } from './UsageCard.tsx';

const meta = { title: 'Session Chat/UsageCard' };
export default meta;

const at = (used: number, cost?: { amount: number; currency: string }) => ({
  ...(cost === undefined ? {} : { cost }),
  size: 200_000,
  used,
});

export const Low = () => <UsageCard usage={at(40_000)} />;
export const High = () => <UsageCard usage={at(160_000)} />;
export const NearFullWithCost = () => <UsageCard usage={at(190_000, { amount: 1.23, currency: 'USD' })} />;
