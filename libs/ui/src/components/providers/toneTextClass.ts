import type { StatusTone } from '@lib/orchestration/harness/providerView';

/** Tone to text color via the theme tokens (success, warning, info and destructive). */
export const toneTextClass = (tone: StatusTone): string => {
  switch (tone) {
    case 'error':
      return 'text-destructive';
    case 'info':
      return 'text-info-foreground';
    case 'neutral':
      return 'text-muted-foreground';
    case 'success':
      return 'text-success-foreground';
    case 'warning':
      return 'text-warning-foreground';
  }
};
