import type { usageBarColor } from './usageMetrics.ts';

type Tone = ReturnType<typeof usageBarColor>;

/** Theme-token classes per usage tone (full literals so Tailwind sees them). */
export const USAGE_BAR_CLASS: Record<Tone, string> = {
  destructive: '[&_[data-slot=progress-indicator]]:bg-destructive',
  success: '[&_[data-slot=progress-indicator]]:bg-success',
  warning: '[&_[data-slot=progress-indicator]]:bg-warning',
};

export const USAGE_RING_CLASS: Record<Tone, string> = {
  destructive: 'stroke-destructive',
  success: 'stroke-success',
  warning: 'stroke-warning',
};
