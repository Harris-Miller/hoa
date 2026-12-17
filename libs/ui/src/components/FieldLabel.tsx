import type { FC, ReactNode } from 'react';

import { cn } from '#ui/hoa/cn';

/** Left-of-control plain-text label (desktop chrome — not a floating label). Owns the row. */
export const FieldLabel: FC<{
  readonly children: ReactNode;
  readonly fullWidth?: boolean;
  readonly htmlFor?: string;
  readonly id?: string;
  readonly label: ReactNode;
}> = ({ children, fullWidth = false, htmlFor, id, label }) => (
  <div className={cn('flex items-center gap-2', fullWidth && 'w-full')}>
    <label className="shrink-0 text-sm" htmlFor={htmlFor} id={id}>
      {label}
    </label>
    {fullWidth ? <div className="min-w-0 flex-1">{children}</div> : children}
  </div>
);
