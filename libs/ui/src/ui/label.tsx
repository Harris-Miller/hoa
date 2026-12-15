'use client';

import type React from 'react';

import { cn } from '#ui/hoa/cn';

export const Label = (props: React.ComponentProps<'label'>) => {
  const { children, className, htmlFor, ...rest } = props;

  return (
    <label
      className={cn(
        'gap-2 text-sm leading-none font-medium group-data-[disabled=true]:opacity-50 peer-disabled:opacity-50 flex select-none items-center peer-disabled:cursor-not-allowed group-data-[disabled=true]:pointer-events-none',
        // Base UI's Checkbox and Switch are spans, which `peer-disabled` never
        // matches: they mark a disabled state with `data-disabled`.
        'peer-data-disabled:cursor-not-allowed peer-data-disabled:opacity-50',
        className,
      )}
      data-slot="label"
      htmlFor={htmlFor}
      {...rest}
    >
      {children}
    </label>
  );
};
