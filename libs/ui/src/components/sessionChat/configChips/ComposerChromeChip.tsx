import { ChevronDown } from 'lucide-react';
import type { ComponentProps, FC } from 'react';

import { Button } from '#ui/button';
import { cn } from '#ui/hoa/cn';

/**
 * Pill chip used by composer / handoff Config chrome. Interactive, it is a ghost `Button` that works as a menu or
 * popover trigger's `render` (its open look comes from the button's `aria-expanded` style); otherwise a plain label.
 */
export const ComposerChromeChip: FC<ComponentProps<typeof Button> & { readonly interactive?: boolean }> = ({
  children,
  className,
  disabled = false,
  interactive = true,
  ...rest
}) => {
  if (!interactive) {
    return (
      <span
        aria-disabled={disabled || undefined}
        className={cn(
          'inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground',
          disabled && 'opacity-50',
          className,
        )}
      >
        {children}
      </span>
    );
  }
  return (
    <Button
      className={cn('font-normal text-muted-foreground', className)}
      disabled={disabled}
      pill
      size="xs"
      variant="ghost"
      {...rest}
    >
      {children}
      <ChevronDown aria-hidden className="opacity-70" />
    </Button>
  );
};
