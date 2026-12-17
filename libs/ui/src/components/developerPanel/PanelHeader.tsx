import type { LucideIcon } from 'lucide-react';
import type { FC, ReactNode } from 'react';

import { PANEL_HEADER_HEIGHT } from '../../theme/tokens.ts';
import { IconTooltipButton } from '../IconTooltipButton.tsx';

/** A left or developer panel's header row: title (and `titleEnd`) on the left, `beforeClose` and the close button on the right. */
export const PanelHeader: FC<{
  readonly beforeClose?: ReactNode;
  readonly closeAriaLabel: string;
  readonly closeIcon: LucideIcon;
  readonly onClose: () => void;
  readonly title: ReactNode;
  readonly titleEnd?: ReactNode;
}> = ({ beforeClose, closeAriaLabel, closeIcon, onClose, title, titleEnd }) => (
  <div className="box-border flex shrink-0 items-center justify-between px-4" style={{ height: PANEL_HEADER_HEIGHT }}>
    <div className="flex min-w-0 items-center gap-1">
      {typeof title === 'string' ? <h2 className="m-0 text-lg font-medium">{title}</h2> : title}
      {titleEnd}
    </div>
    <div className="flex items-center gap-2">
      {beforeClose}
      <IconTooltipButton icon={closeIcon} label={closeAriaLabel} onClick={onClose} />
    </div>
  </div>
);
