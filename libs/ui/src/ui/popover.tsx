'use client';

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import type React from 'react';

import { cn } from '#ui/hoa/cn';

export const Popover = (props: PopoverPrimitive.Root.Props) => <PopoverPrimitive.Root data-slot="popover" {...props} />;

export const PopoverTrigger = (props: PopoverPrimitive.Trigger.Props) => (
  <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
);

export const PopoverContent = (
  props: PopoverPrimitive.Popup.Props &
    Pick<PopoverPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'>,
) => {
  const { className, align = 'center', alignOffset = 0, side = 'bottom', sideOffset = 4, ...rest } = props;

  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        className="isolate z-[1500]"
        side={side}
        sideOffset={sideOffset}
      >
        <PopoverPrimitive.Popup
          className={cn(
            'z-[1500] flex w-72 origin-(--transform-origin) flex-col gap-4 rounded-lg bg-popover p-2.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
            className,
          )}
          data-slot="popover-content"
          {...rest}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
};

export const PopoverHeader = (props: React.ComponentProps<'div'>) => {
  const { className, ...rest } = props;

  return <div className={cn('flex flex-col gap-1 text-xs', className)} data-slot="popover-header" {...rest} />;
};

export const PopoverTitle = (props: PopoverPrimitive.Title.Props) => {
  const { className, ...rest } = props;

  return (
    <PopoverPrimitive.Title className={cn('text-sm font-medium', className)} data-slot="popover-title" {...rest} />
  );
};

export const PopoverDescription = (props: PopoverPrimitive.Description.Props) => {
  const { className, ...rest } = props;

  return (
    <PopoverPrimitive.Description
      className={cn('text-muted-foreground', className)}
      data-slot="popover-description"
      {...rest}
    />
  );
};
