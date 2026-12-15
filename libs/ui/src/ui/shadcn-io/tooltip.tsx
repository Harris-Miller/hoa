'use client';

import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { createContext, useContext, useEffect, useId, useMemo, useState } from 'react';

import { cn } from '#ui/hoa/cn';

// Base UI gives the popup no role and the trigger no `aria-describedby`, so a
// screen reader would never read the tooltip. While the popup is in the DOM it
// reports its id here, and the trigger points `aria-describedby` at it.
const TooltipDescriptionContext = createContext<{
  descriptionId: string | null;
  setDescriptionId: (id: string | null) => void;
} | null>(null);

const TooltipDescription = (props: { id: string }) => {
  const { id } = props;
  const setDescriptionId = useContext(TooltipDescriptionContext)?.setDescriptionId;

  useEffect(() => {
    setDescriptionId?.(id);
    return () => setDescriptionId?.(null);
  }, [id, setDescriptionId]);

  return null;
};

export const TooltipProvider = (props: TooltipPrimitive.Provider.Props) => {
  const { delay = 0, ...rest } = props;

  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delay={delay} {...rest} />;
};

export const Tooltip = (props: TooltipPrimitive.Root.Props) => {
  const [descriptionId, setDescriptionId] = useState<string | null>(null);
  const value = useMemo(() => ({ descriptionId, setDescriptionId }), [descriptionId]);

  return (
    <TooltipDescriptionContext.Provider value={value}>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} />
    </TooltipDescriptionContext.Provider>
  );
};

export const TooltipTrigger = (props: TooltipPrimitive.Trigger.Props) => {
  const { 'aria-describedby': ariaDescribedBy, ...rest } = props;
  const descriptionId = useContext(TooltipDescriptionContext)?.descriptionId;

  return (
    <TooltipPrimitive.Trigger
      aria-describedby={[ariaDescribedBy, descriptionId].filter(Boolean).join(' ') || undefined}
      data-slot="tooltip-trigger"
      {...rest}
    />
  );
};

export const TooltipArrow = (props: TooltipPrimitive.Arrow.Props) => {
  const { className, ...rest } = props;

  return (
    <TooltipPrimitive.Arrow
      className={cn(
        'size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] data-[side=inline-end]:top-1/2! data-[side=inline-end]:-start-1 data-[side=inline-end]:-translate-y-1/2 data-[side=inline-start]:top-1/2! data-[side=inline-start]:-end-1 data-[side=inline-start]:-translate-y-1/2 z-50 bg-foreground fill-foreground data-[side=bottom]:top-1 data-[side=left]:top-1/2! data-[side=right]:top-1/2! data-[side=left]:-right-1 data-[side=top]:-bottom-2.5 data-[side=right]:-left-1 data-[side=left]:-translate-y-1/2 data-[side=right]:-translate-y-1/2',
        className,
      )}
      data-slot="tooltip-arrow"
      {...rest}
    />
  );
};

export const TooltipContent = (
  props: TooltipPrimitive.Popup.Props &
    Pick<TooltipPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'>,
) => {
  const {
    className,
    side = 'top',
    sideOffset = 4,
    align = 'center',
    alignOffset = 0,
    id: idProp,
    children,
    ...rest
  } = props;
  const generatedId = useId();
  const id = idProp ?? generatedId;

  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        className="isolate z-[1400]"
        data-slot="tooltip-positioner"
        side={side}
        sideOffset={sideOffset}
      >
        <TooltipPrimitive.Popup
          className={cn(
            'data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-[1400] inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs has-data-[slot=kbd]:pe-1.5 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm data-[side=inline-start]:slide-in-from-end-2 data-[side=inline-end]:slide-in-from-start-2 w-fit max-w-xs origin-(--transform-origin) bg-foreground text-background',
            className,
          )}
          data-slot="tooltip-content"
          id={id}
          role="tooltip"
          {...rest}
        >
          {children}
          <TooltipArrow />
          <TooltipDescription id={id} />
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
};
