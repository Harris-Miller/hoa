import type { SessionUsage } from '../../../host/sessionUsage.ts';

export const usagePercent = (usage: SessionUsage): number => (usage.size > 0 ? (usage.used / usage.size) * 100 : 0);

export const usageBarColor = (percent: number): 'destructive' | 'success' | 'warning' => {
  if (percent >= 90) {
    return 'destructive';
  }
  if (percent >= 75) {
    return 'warning';
  }
  return 'success';
};

export const formatUsageCost = (cost: { readonly amount: number; readonly currency: string }): string => {
  try {
    return new Intl.NumberFormat(undefined, { currency: cost.currency, style: 'currency' }).format(cost.amount);
  } catch {
    return `${cost.amount} ${cost.currency}`;
  }
};
