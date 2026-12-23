'use client';

import { Toggle as TogglePrimitive } from '@base-ui/react/toggle';
import { cn } from 'cn';
import type React from 'react';
import type { VariantProps } from 'tailwind-variants';

import { toggleVariants } from '#ui/toggle-variants';

export interface ToggleProps extends TogglePrimitive.Props, VariantProps<typeof toggleVariants> {}

export const Toggle = (props: ToggleProps) => {
  const { variant = 'default', size = 'md', className, ...rest } = props;

  return <TogglePrimitive className={cn(toggleVariants({ size, variant }), className)} data-slot="toggle" {...rest} />;
};

export const ToggleIndicator = (props: React.ComponentProps<'span'>) => {
  const { className, children, ...rest } = props;

  return (
    <span className={cn('flex items-center gap-2', className)} data-slot="toggle-indicator" {...rest}>
      {children}
    </span>
  );
};
