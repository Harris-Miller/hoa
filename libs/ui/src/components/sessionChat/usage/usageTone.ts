import type { UsageLevel } from './usageMetrics.ts';

/** Theme-token classes per usage level (full literals so Tailwind sees them); the only place levels meet UI tokens. */
export const USAGE_BAR_INDICATOR_CLASS: Record<UsageLevel, string> = {
  critical: 'bg-destructive',
  ok: 'bg-success',
  warning: 'bg-warning',
};

export const USAGE_RING_CLASS: Record<UsageLevel, string> = {
  critical: 'stroke-destructive',
  ok: 'stroke-success',
  warning: 'stroke-warning',
};
