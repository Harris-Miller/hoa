'use client';

import { Dialog as SheetPrimitive } from '@base-ui/react/dialog';
import { XIcon } from 'lucide-react';
import type React from 'react';

import { cn } from '#ui/hoa/cn';
import { Button } from '#ui/shadcn-io/button';

export const Sheet = (props: SheetPrimitive.Root.Props) => <SheetPrimitive.Root data-slot="sheet" {...props} />;

export const SheetTrigger = (props: SheetPrimitive.Trigger.Props) => (
  <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
);

export const SheetClose = (props: SheetPrimitive.Close.Props) => (
  <SheetPrimitive.Close data-slot="sheet-close" {...props} />
);

export const SheetPortal = (props: SheetPrimitive.Portal.Props) => (
  <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
);

export const SheetOverlay = (props: SheetPrimitive.Backdrop.Props) => {
  const { className, ...rest } = props;

  return (
    <SheetPrimitive.Backdrop
      className={cn(
        'bg-black/10 supports-backdrop-filter:backdrop-blur-xs fixed inset-0 z-50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0',
        className,
      )}
      data-slot="sheet-overlay"
      {...rest}
    />
  );
};

interface SheetContentProps extends SheetPrimitive.Popup.Props {
  /**
   * Show close button at the top right corner
   *
   * @default true
   */
  showCloseButton?: boolean;
  /**
   * Edge of the screen where the sheet appears.
   *
   * @default "right"
   */
  side?: 'top' | 'right' | 'bottom' | 'left';
}

export const SheetContent = (props: SheetContentProps) => {
  const { className, children, side = 'right', showCloseButton = true, ...rest } = props;

  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        className={cn(
          'bg-popover text-popover-foreground fixed z-50 flex flex-col gap-4 bg-clip-padding text-sm shadow-lg transition duration-200 ease-in-out data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem] data-ending-style:opacity-0 data-starting-style:opacity-0',
          className,
        )}
        data-side={side}
        data-slot="sheet-content"
        {...rest}
      >
        {children}
        {showCloseButton ? (
          <SheetClose render={<Button className="absolute end-3 top-3 z-10" size="icon-sm" variant="ghost" />}>
            <XIcon aria-hidden="true" />
            <span className="sr-only">Close</span>
          </SheetClose>
        ) : null}
      </SheetPrimitive.Popup>
    </SheetPortal>
  );
};

export const SheetTitle = (props: SheetPrimitive.Title.Props) => {
  const { className, ...rest } = props;

  return (
    <SheetPrimitive.Title
      className={cn('text-foreground text-base font-medium font-heading', className)}
      data-slot="sheet-title"
      {...rest}
    />
  );
};

export const SheetDescription = (props: SheetPrimitive.Description.Props) => {
  const { className, ...rest } = props;

  return (
    <SheetPrimitive.Description
      className={cn('text-muted-foreground text-sm', className)}
      data-slot="sheet-description"
      {...rest}
    />
  );
};

interface SheetHeaderProps extends React.ComponentProps<'div'> {
  /**
   * The description of the sheet
   */
  description?: string;
  /**
   * The title of the sheet
   */
  title?: string;
}

export const SheetHeader = (props: SheetHeaderProps) => {
  const { className, title, description, children, ...rest } = props;

  return (
    <div className={cn('gap-0.5 p-4 flex flex-col', className)} data-slot="sheet-header" {...rest}>
      {title !== undefined && title !== '' ? <SheetTitle>{title}</SheetTitle> : null}
      {description !== undefined && description !== '' ? <SheetDescription>{description}</SheetDescription> : null}
      {(title === undefined || title === '') && typeof children === 'string' ? (
        <SheetTitle>{children}</SheetTitle>
      ) : (
        children
      )}
    </div>
  );
};

export const SheetFooter = (props: React.ComponentProps<'div'>) => {
  const { className, ...rest } = props;

  return <div className={cn('gap-2 p-4 mt-auto flex flex-col', className)} data-slot="sheet-footer" {...rest} />;
};
