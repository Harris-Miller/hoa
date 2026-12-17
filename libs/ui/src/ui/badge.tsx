import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { tv } from 'tailwind-variants';
import type { VariantProps } from 'tailwind-variants';

import { cn } from '#ui/hoa/cn';

export const badgeVariants = tv({
  base: 'group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!',
  defaultVariants: {
    variant: 'default',
  },
  variants: {
    pill: {
      true: 'rounded-full',
    },
    size: {
      lg: 'h-6.5 min-w-6.5 px-2 text-sm',
      md: '',
      sm: 'h-5 min-w-5 px-1',
    },
    variant: {
      default: 'bg-primary text-primary-foreground [a]:hover:bg-primary/80',
      destructive:
        'bg-destructive/10 text-destructive dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20',
      ghost: 'hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50',
      info: [
        'border-info/20 bg-info/10 text-info-foreground',
        'focus-visible:border-info focus-visible:ring-info/50',
        '[a&]:hover:bg-info/20',
      ],
      link: 'text-primary underline-offset-4 hover:underline',
      outline: 'border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground',
      secondary: 'bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80',
      success: [
        'border-success/20 bg-success/10 text-success-foreground',
        'focus-visible:border-success focus-visible:ring-success/20',
        '[a&]:hover:bg-success/20',
      ],
      warning: [
        'border-warning/20 bg-warning/10 text-warning-foreground',
        'focus-visible:border-warning focus-visible:ring-warning/20',
        'dark:focus-visible:ring-warning/40',
        '[a&]:hover:bg-warning/20',
      ],
    },
  },
});

export type BadgeVariant = VariantProps<typeof badgeVariants>['variant'];

export interface BadgeProps extends useRender.ComponentProps<'span'>, VariantProps<typeof badgeVariants> {}

export const Badge = (props: BadgeProps) => {
  const { className, pill, render, size, variant = 'default', ...rest } = props;

  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>({ className: cn(badgeVariants({ pill, size, variant }), className) }, rest),
    render,
    state: {
      slot: 'badge',
      variant,
    },
  });
};
