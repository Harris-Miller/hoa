import type { SessionUsage } from '@lib/orchestration/harness/sessionUsage';

export const usagePercent = (usage: SessionUsage): number => (usage.size > 0 ? (usage.used / usage.size) * 100 : 0);

export type UsageLevel = 'critical' | 'ok' | 'warning';

export const usageLevel = (percent: number): UsageLevel => {
  if (percent >= 90) {
    return 'critical';
  }
  if (percent >= 75) {
    return 'warning';
  }
  return 'ok';
};

export const formatUsageCost = (cost: { readonly amount: number; readonly currency: string }): string => {
  try {
    return new Intl.NumberFormat(undefined, { currency: cost.currency, style: 'currency' }).format(cost.amount);
  } catch {
    return `${cost.amount} ${cost.currency}`;
  }
};
