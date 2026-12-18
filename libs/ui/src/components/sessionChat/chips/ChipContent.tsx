import type { FC } from 'react';

import { cn } from '#ui/hoa/cn';

import { FileChipIcon } from '../../fileChipIcons/FileChipIcon.tsx';

type ComposerChipSharedProps = {
  readonly className?: string;
  readonly label: string;
  readonly testId?: string;
};

export type ChipContentProps =
  | ({ readonly href?: string; readonly kind: 'markdownLink' } & ComposerChipSharedProps)
  | ({ readonly kind: 'command' } & ComposerChipSharedProps);

// inline-block (not inline-flex): the baseline comes from the label text. inline-flex lets a leading file icon
// (replaced element) own the baseline and float the pill.
const BASE =
  'mx-[0.15em] inline-block select-none whitespace-nowrap rounded-sm px-1 py-[0.05em] align-baseline leading-none';
const KIND = {
  command: 'bg-command-chip text-command-chip-foreground',
  markdownLink: 'bg-primary/8 text-primary',
} as const;

/** Chip shared by the composer editor and the transcript (`className` overrides the base, e.g. to wrap). */
export const ChipContent: FC<ChipContentProps> = props => {
  const { className, kind, label, testId } = props;
  return (
    <span className={cn(BASE, KIND[kind], className)} contentEditable={false} data-testid={testId}>
      {kind === 'markdownLink' ? (
        <FileChipIcon className="mr-[0.25em] size-[0.875em]" href={props.href} label={label} />
      ) : null}
      {label}
    </span>
  );
};
