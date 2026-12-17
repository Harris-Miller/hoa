import type { LucideIcon } from 'lucide-react';
import type { FC, ReactNode } from 'react';

import { cn } from '#ui/hoa/cn';

import { IconTooltipButton } from './IconTooltipButton.tsx';

export type PageNavItem = {
  readonly active: boolean;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onSelect: () => void;
};

/** Presentational left page switcher: `items` on top, then `footer` (e.g. the Updates indicator) and `bottom` (Settings) pinned to the bottom. */
export const PageNavRail: FC<{
  readonly bottom: readonly PageNavItem[];
  readonly footer?: ReactNode;
  readonly items: readonly PageNavItem[];
}> = ({ bottom, footer, items }) => {
  const renderItem = (item: PageNavItem) => (
    <div className={cn('rounded-lg', item.active && 'bg-accent text-primary')} key={item.label}>
      <IconTooltipButton icon={item.icon} label={item.label} onClick={item.onSelect} side="right" />
    </div>
  );
  return (
    <nav className="flex w-13 shrink-0 flex-col items-center gap-2 border-r border-solid border-border bg-card py-2">
      {items.map(renderItem)}
      <div className="mt-auto">{footer}</div>
      {bottom.map(renderItem)}
    </nav>
  );
};
