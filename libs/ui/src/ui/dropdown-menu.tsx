'use client';

import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { ChevronRightIcon } from 'lucide-react';
import type { ComponentProps } from 'react';

import { cn } from '#ui/hoa/cn';

export const DropdownMenu = (props: MenuPrimitive.Root.Props) => (
  <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
);

export const DropdownMenuTrigger = (props: MenuPrimitive.Trigger.Props) => (
  <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
);

export const DropdownMenuContent = (
  props: MenuPrimitive.Popup.Props &
    Pick<MenuPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'>,
) => {
  const { align = 'start', alignOffset = 0, side = 'bottom', sideOffset = 4, className, ...rest } = props;

  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        className="isolate z-[1500] outline-none"
        side={side}
        sideOffset={sideOffset}
      >
        <MenuPrimitive.Popup
          className={cn(
            'bg-popover text-popover-foreground ring-foreground/10 data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-[1500] max-h-(--available-height) min-w-32 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg p-1 shadow-md ring-1 duration-100 outline-none data-closed:overflow-hidden',
            className,
          )}
          data-slot="dropdown-menu-content"
          {...rest}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
};

const ITEM_CLASS =
  "group/dropdown-menu-item relative flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs/relaxed outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5 data-[variant=destructive]:*:[svg]:text-destructive";

export const DropdownMenuItem = (
  props: MenuPrimitive.Item.Props & {
    variant?: 'default' | 'destructive';
  },
) => {
  const { className, variant = 'default', ...rest } = props;

  return (
    <MenuPrimitive.Item
      className={cn(ITEM_CLASS, className)}
      data-slot="dropdown-menu-item"
      data-variant={variant}
      {...rest}
    />
  );
};

/** Single-select group: items announce as `menuitemradio` with `aria-checked`. */
export const DropdownMenuRadioGroup = <Value extends string>(
  props: Omit<MenuPrimitive.RadioGroup.Props, 'onValueChange' | 'value'> & {
    readonly onValueChange: (value: Value) => void;
    readonly value: Value | undefined;
  },
) => <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;

export const DropdownMenuRadioItem = (props: MenuPrimitive.RadioItem.Props) => {
  const { className, ...rest } = props;

  return (
    <MenuPrimitive.RadioItem
      className={cn(ITEM_CLASS, className)}
      data-slot="dropdown-menu-radio-item"
      data-variant="default"
      {...rest}
    />
  );
};

export const DropdownMenuSub = (props: MenuPrimitive.SubmenuRoot.Props) => (
  <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />
);

export const DropdownMenuSubTrigger = (props: MenuPrimitive.SubmenuTrigger.Props) => {
  const { className, children, ...rest } = props;

  return (
    <MenuPrimitive.SubmenuTrigger
      className={cn(
        "relative flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs/relaxed outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-popup-open:bg-accent data-popup-open:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      data-slot="dropdown-menu-sub-trigger"
      {...rest}
    >
      {children}
      <ChevronRightIcon aria-hidden className="ms-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
};

export const DropdownMenuSubContent = (props: ComponentProps<typeof DropdownMenuContent>) => (
  <DropdownMenuContent
    align="start"
    alignOffset={-4}
    className="w-auto min-w-24"
    data-slot="dropdown-menu-sub-content"
    side="right"
    sideOffset={0}
    {...props}
  />
);
