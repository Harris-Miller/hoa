'use client';

import { Progress as ProgressPrimitive } from '@base-ui/react/progress';

import { cn } from '#ui/hoa/cn';

export const ProgressTrack = (props: ProgressPrimitive.Track.Props) => {
  const { className, ...rest } = props;

  return (
    <ProgressPrimitive.Track
      className={cn('relative flex h-1 w-full items-center overflow-x-hidden rounded-md bg-muted', className)}
      data-slot="progress-track"
      {...rest}
    />
  );
};

export const ProgressIndicator = (props: ProgressPrimitive.Indicator.Props) => {
  const { className, ...rest } = props;

  return (
    <ProgressPrimitive.Indicator
      className={cn('h-full bg-primary transition-all', className)}
      data-slot="progress-indicator"
      {...rest}
    />
  );
};

export const Progress = (props: ProgressPrimitive.Root.Props & { readonly indicatorClassName?: string }) => {
  const { className, children, indicatorClassName, ...rest } = props;

  return (
    <ProgressPrimitive.Root className={cn('flex flex-wrap gap-3', className)} data-slot="progress" {...rest}>
      {children}
      <ProgressTrack>
        <ProgressIndicator className={indicatorClassName} />
      </ProgressTrack>
    </ProgressPrimitive.Root>
  );
};

export const ProgressLabel = (props: ProgressPrimitive.Label.Props) => {
  const { className, ...rest } = props;

  return (
    <ProgressPrimitive.Label
      className={cn('text-xs/relaxed font-medium', className)}
      data-slot="progress-label"
      {...rest}
    />
  );
};

export const ProgressValue = (props: ProgressPrimitive.Value.Props) => {
  const { className, ...rest } = props;

  return (
    <ProgressPrimitive.Value
      className={cn('ml-auto text-xs/relaxed text-muted-foreground tabular-nums', className)}
      data-slot="progress-value"
      {...rest}
    />
  );
};
