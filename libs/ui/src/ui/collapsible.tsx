'use client';

import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible';
import { ChevronDownIcon } from 'lucide-react';
import type React from 'react';

import { cn } from '#ui/hoa/cn';

export const Collapsible = (props: CollapsiblePrimitive.Root.Props) => {
  const { className, ...rest } = props;

  return <CollapsiblePrimitive.Root className={cn('group/collapsible', className)} data-slot="collapsible" {...rest} />;
};

export const CollapsibleTrigger = (props: CollapsiblePrimitive.Trigger.Props) => {
  const { className, ...rest } = props;

  return <CollapsiblePrimitive.Trigger className={className} data-slot="collapsible-trigger" {...rest} />;
};

export const CollapsibleContent = (
  props: CollapsiblePrimitive.Panel.Props & {
    /** Opens and closes it at once, without the height animation. */
    disableAnimation?: boolean;
  },
) => {
  const { className, disableAnimation = false, ...rest } = props;

  // The panel itself animates its height, from Base UI's measured
  // `--collapsible-panel-height` to 0 and back, as shadcn/ui's does, so its
  // `className` lands on the panel. Put vertical padding, margins and borders
  // on a child: the panel shrinks to a height of 0 and they would show.
  // Closed content stays mounted (hidden), so fields inside keep their
  // values and stay in their form; pass `keepMounted={false}` to drop it.
  return (
    <CollapsiblePrimitive.Panel
      className={cn(
        'overflow-hidden',
        disableAnimation
          ? 'transition-none'
          : 'h-(--collapsible-panel-height) transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none',
        className,
      )}
      data-slot="collapsible-content"
      keepMounted
      {...rest}
    />
  );
};

export const CollapsibleIndicator = (props: React.ComponentProps<'span'>) => {
  const { className, children, ...rest } = props;

  return (
    <span
      className={cn('group-data-open/collapsible:[&_svg]:rotate-180', className)}
      data-slot="collapsible-indicator"
      {...rest}
    >
      {children ?? (
        <ChevronDownIcon
          aria-hidden="true"
          className="transition-transform duration-200 motion-reduce:transition-none!"
        />
      )}
    </span>
  );
};
