'use client';

import { Toggle as TogglePrimitive } from '@base-ui/react/toggle';
import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group';
import React, { useMemo } from 'react';
import type { VariantProps } from 'tailwind-variants';

import { cn } from '#ui/hoa/cn';
import { toggleVariants } from '#ui/shadcn-io/toggle';

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    orientation?: 'horizontal' | 'vertical';
    spacing?: number;
  }
>({
  orientation: 'horizontal',
  spacing: 2,
});

export const ToggleGroup = (
  props: ToggleGroupPrimitive.Props &
    VariantProps<typeof toggleVariants> & {
      orientation?: 'horizontal' | 'vertical';
      /**
       * The gap between items, in spacing units. At `0` they join into one bar.
       */
      spacing?: number;
    },
) => {
  const {
    className,
    // No defaults: an item's own `variant` and `size` apply unless the group
    // sets them (the items default to `default` and `md`).
    variant,
    size,
    spacing = 2,
    orientation = 'horizontal',
    children,
    style,
    ...rest
  } = props;
  const contextValue = useMemo(() => ({ orientation, size, spacing, variant }), [orientation, size, spacing, variant]);

  return (
    <ToggleGroupPrimitive
      className={cn(
        'rounded-lg data-[size=sm]:rounded-[min(var(--radius-md),10px)] group/toggle-group flex w-fit flex-row items-center gap-[--spacing(var(--gap))] data-vertical:flex-col data-vertical:items-stretch',
        className,
      )}
      data-orientation={orientation}
      data-size={size}
      data-slot="toggle-group"
      data-spacing={spacing}
      data-variant={variant}
      orientation={orientation}
      style={state => {
        const base: React.CSSProperties | undefined = typeof style === 'function' ? style(state) : style;
        return { '--gap': spacing, ...base } as React.CSSProperties;
      }}
      {...rest}
    >
      <ToggleGroupContext.Provider value={contextValue}>{children}</ToggleGroupContext.Provider>
    </ToggleGroupPrimitive>
  );
};

export const ToggleGroupItem = (props: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) => {
  const { className, children, variant = 'default', size = 'md', ...rest } = props;
  const context = React.useContext(ToggleGroupContext);
  const resolvedVariant = context.variant ?? variant;
  const resolvedSize = context.size ?? size;

  return (
    <TogglePrimitive
      className={cn(
        'group-data-[spacing=0]/toggle-group:rounded-none group-data-[spacing=0]/toggle-group:px-2 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-end]:pe-1.5 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-start]:ps-1.5 group-data-horizontal/toggle-group:data-[spacing=0]:first:rounded-s-lg group-data-vertical/toggle-group:data-[spacing=0]:first:rounded-t-lg group-data-horizontal/toggle-group:data-[spacing=0]:last:rounded-e-lg group-data-vertical/toggle-group:data-[spacing=0]:last:rounded-b-lg shrink-0 focus:z-10 focus-visible:z-10 group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:border-s-0 group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:border-t-0 group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:first:border-s group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:first:border-t',
        toggleVariants({
          size: resolvedSize,
          variant: resolvedVariant,
        }),
        className,
      )}
      data-size={resolvedSize}
      data-slot="toggle-group-item"
      data-spacing={context.spacing}
      data-variant={resolvedVariant}
      {...rest}
    >
      {children}
    </TogglePrimitive>
  );
};
