import type { SxProps, Theme } from '@mui/material/styles';
import SvgIcon from '@mui/material/SvgIcon';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import type { LucideIcon } from 'lucide-react';
import type { FC } from 'react';

export type LucideMuiIconProps = {
  readonly icon: LucideIcon;
} & Omit<SvgIconProps, 'component'>;

const lucideFillSx = { fill: 'none' } as const;

/** Lucide glyph sized/colored like a MUI icon (`fontSize`, `sx`, `color`). */
export const LucideMuiIcon: FC<LucideMuiIconProps> = ({ icon: Icon, sx, fontSize = 'medium', ...muiProps }) => (
  // MUI SvgIcon defaults to CSS `fill: currentColor`, which paints Lucide's stroke paths solid.
  // Lucide sets fill="none" as an SVG attribute; CSS wins, so force fill none here.
  <SvgIcon
    component={Icon}
    inheritViewBox
    fontSize={fontSize}
    sx={
      [
        lucideFillSx,
        { fontSize: fontSize === 'inherit' ? 'inherit' : fontSize === 'small' ? 14 : fontSize === 'large' ? 20 : 16 },
        ...(Array.isArray(sx) ? (sx as Extract<SxProps<Theme>, readonly unknown[]>) : sx === undefined ? [] : [sx]),
      ] as SxProps<Theme>
    }
    {...muiProps}
  />
);
