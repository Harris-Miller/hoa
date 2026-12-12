import Box from '@mui/material/Box';
import Drawer from '@mui/material/Drawer';
import InputAdornment from '@mui/material/InputAdornment';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import { useTheme } from '@mui/material/styles';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ArrowLeft, ArrowRightLeft, Bot, Info, Layers, Menu, Palette, Search, Settings, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { filterSettingsCategories, settingsCategoryLabel } from '../settings/settingsCategories.ts';
import type { SettingsCategoryId } from '../settings/settingsCategories.ts';
import { PANEL_HEADER_HEIGHT } from '../theme/tokens.ts';
import { IconTooltipButton } from './IconTooltipButton.tsx';
import { LucideMuiIcon } from './LucideMuiIcon.tsx';
import { RestoreUserSettingsDefaultsControl } from './RestoreUserSettingsDefaultsControl.tsx';
import { UserSettingsLoadFailureAlert } from './UserSettingsLoadFailureAlert.tsx';

const icons = {
  general: Settings,
  appearance: Palette,
  providers: Bot,
  handoffs: ArrowRightLeft,
  workstreams: Layers,
  about: Info,
};

/** Router-independent settings navigation and responsive page chrome. */
export const SettingsShell: FC<{
  readonly category: SettingsCategoryId;
  /** Extra top inset in CSS pixels for the temporary drawer only. */
  readonly floatingDrawerTopPadding?: number;
  readonly onSelectCategory: (category: SettingsCategoryId) => void;
  /** Renders a "Back to app" button when given; omit where the host has its own navigation. */
  readonly onBack?: () => void;
  /** Replaces the drawer header's "Settings" text (e.g. the application title). */
  readonly appTitle?: ReactNode;
  /** Page title rendered under the drawer header, above the search field. */
  readonly pageTitle?: ReactNode;
  readonly children: ReactNode;
}> = ({ appTitle, category, onSelectCategory, onBack, pageTitle, children, floatingDrawerTopPadding = 0 }) => {
  const settingsTheme = useTheme();
  const wideQuery = settingsTheme.breakpoints.up('md').replace('@media ', '');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const media = window.matchMedia(wideQuery);
    const closeWhenWide = () => {
      if (media.matches) setOpen(false);
    };
    // CSS switches the layout; closing releases the modal's focus trap and aria-hidden state.
    closeWhenWide();
    media.addEventListener('change', closeWhenWide);
    return () => {
      media.removeEventListener('change', closeWhenWide);
    };
  }, [open, wideQuery]);
  const drawerContent = (floating: boolean) => (
    <>
      <Box
        sx={{
          alignItems: 'center',
          borderColor: 'divider',
          boxSizing: 'border-box',
          display: 'flex',
          flexShrink: 0,
          height: PANEL_HEADER_HEIGHT,
          px: 2,
        }}
      >
        {appTitle === undefined ? (
          <Typography component="h2" noWrap sx={{ flex: 1, fontWeight: 600 }} variant="subtitle1">
            Settings
          </Typography>
        ) : (
          <Box sx={{ flex: 1, minWidth: 0 }}>{appTitle}</Box>
        )}
        {floating ? (
          <IconTooltipButton
            icon={X}
            label="Close settings drawer"
            onClick={() => {
              setOpen(false);
            }}
          />
        ) : null}
      </Box>
      {pageTitle}
      <Box sx={{ p: 1.5 }}>
        <TextField
          fullWidth
          size="small"
          placeholder="Search settings…"
          value={query}
          onChange={event => {
            setQuery(event.target.value);
          }}
          slotProps={{
            htmlInput: { 'aria-label': 'Search settings' },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <LucideMuiIcon icon={Search} fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
          sx={{ mb: 2, '& .MuiOutlinedInput-root': { borderRadius: 10 } }}
        />
        <Box component="nav" aria-label="Settings categories">
          {filterSettingsCategories(query).map(item => (
            <ListItemButton
              key={item.id}
              selected={category === item.id}
              aria-current={category === item.id ? 'page' : undefined}
              sx={{ borderRadius: 2 }}
              onClick={() => {
                onSelectCategory(item.id);
                setOpen(false);
              }}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <LucideMuiIcon icon={icons[item.id]} fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={item.label}
                slotProps={{ primary: { variant: 'body2', sx: { fontSize: 12, lineHeight: 1.625 } } }}
              />
            </ListItemButton>
          ))}
        </Box>
      </Box>
    </>
  );
  return (
    <Box sx={{ bgcolor: 'background.default', display: 'flex', height: '100%', minHeight: 0, overflow: 'hidden' }}>
      <Drawer
        variant="permanent"
        sx={theme => ({
          display: 'none',
          [theme.breakpoints.up('md')]: { display: 'block' },
          width: 260,
          flexShrink: 0,
          '& .MuiDrawer-paper': {
            boxSizing: 'border-box',
            containerType: 'inline-size',
            height: '100%',
            position: 'relative',
            pt: 0,
            width: 260,
          },
        })}
      >
        {drawerContent(false)}
      </Drawer>
      <Drawer
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        sx={theme => ({
          display: 'block',
          [theme.breakpoints.up('md')]: { display: 'none' },
          '& .MuiDrawer-paper': { width: 260, pt: `${floatingDrawerTopPadding}px` },
        })}
      >
        {drawerContent(true)}
      </Drawer>
      <Box sx={{ display: 'flex', flex: 1, minWidth: 0, flexDirection: 'column' }}>
        <Box
          sx={{
            alignItems: 'center',
            boxSizing: 'border-box',
            display: 'flex',
            borderColor: 'divider',
            height: PANEL_HEADER_HEIGHT,
            flexShrink: 0,
            px: 1,
            gap: 1,
          }}
        >
          {onBack === undefined ? null : <IconTooltipButton icon={ArrowLeft} label="Back to app" onClick={onBack} />}
          <Box sx={theme => ({ display: 'block', [theme.breakpoints.up('md')]: { display: 'none' } })}>
            <IconTooltipButton
              icon={Menu}
              label="Settings categories"
              onClick={() => {
                setOpen(true);
              }}
            />
          </Box>
          <Typography variant="h2" noWrap sx={{ flex: 1, fontWeight: 600 }}>
            {settingsCategoryLabel(category)}
          </Typography>
          <RestoreUserSettingsDefaultsControl />
        </Box>
        <Box
          sx={theme => ({
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            px: 2,
            py: 3,
            [theme.breakpoints.up('md')]: { px: 3 },
          })}
        >
          <Box
            sx={theme => ({ maxWidth: theme.breakpoints.values.md, minWidth: theme.breakpoints.values.xs, mx: 'auto' })}
          >
            <UserSettingsLoadFailureAlert sx={{ mb: 2 }} />
            {children}
          </Box>
        </Box>
      </Box>
    </Box>
  );
};
