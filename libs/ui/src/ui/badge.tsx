import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cn } from 'cn';
import type { VariantProps } from 'tailwind-variants';

import { badgeVariants } from '#ui/badge-variants';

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
