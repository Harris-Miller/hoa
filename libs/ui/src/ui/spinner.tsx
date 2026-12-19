import { cn } from 'cn';
import { Loader2Icon } from 'lucide-react';
import type React from 'react';

export const Spinner = (props: React.ComponentProps<'svg'>) => {
  const { 'aria-label': ariaLabel, className, ...rest } = props;

  return (
    <Loader2Icon
      aria-label={ariaLabel ?? 'Loading'}
      className={cn('size-4 animate-spin motion-reduce:animate-none', className)}
      data-slot="spinner"
      role="status"
      {...rest}
    />
  );
};
