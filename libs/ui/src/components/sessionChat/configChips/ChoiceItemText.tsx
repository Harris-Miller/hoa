import { Check } from 'lucide-react';
import type { FC } from 'react';

/** Label, optional description and a trailing check for the selected choice of a Config chip menu item. */
export const ChoiceItemText: FC<{
  readonly description?: string;
  readonly label: string;
  readonly selected: boolean;
}> = ({ description, label, selected }) => (
  <>
    <span className="flex min-w-0 flex-1 flex-col whitespace-normal">
      <span>{label}</span>
      {description === undefined || description === '' ? null : (
        <span className="text-muted-foreground">{description}</span>
      )}
    </span>
    {selected ? <Check aria-hidden className="shrink-0" /> : null}
  </>
);
