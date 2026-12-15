import { ArrowLeft, ArrowRightLeft, Bot, Info, Layers, Menu, Palette, Settings } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { Button } from '#ui/shadcn-io/button';
import { Input } from '#ui/shadcn-io/input';
import { Sheet, SheetContent, SheetTitle } from '#ui/shadcn-io/sheet';

import { filterSettingsCategories, settingsCategoryLabel } from '../settings/settingsCategories.ts';
import type { SettingsCategoryId } from '../settings/settingsCategories.ts';
import { PANEL_HEADER_HEIGHT } from '../theme/tokens.ts';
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
  readonly floatingDrawerTopPadding?: number;
  readonly onSelectCategory: (category: SettingsCategoryId) => void;
  readonly onBack?: () => void;
  readonly appTitle?: ReactNode;
  readonly pageTitle?: ReactNode;
  readonly children: ReactNode;
}> = ({ appTitle, category, onSelectCategory, onBack, pageTitle, children, floatingDrawerTopPadding = 0 }) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const media = window.matchMedia('(min-width: 900px)');
    const closeWhenWide = () => {
      if (media.matches) setOpen(false);
    };
    closeWhenWide();
    media.addEventListener('change', closeWhenWide);
    return () => {
      media.removeEventListener('change', closeWhenWide);
    };
  }, [open]);
  const drawerContent = (floating: boolean) => (
    <>
      <div className="flex shrink-0 items-center px-4" style={{ height: PANEL_HEADER_HEIGHT }}>
        {floating ? (
          <SheetTitle>{appTitle ?? 'Settings'}</SheetTitle>
        ) : (
          <div className="min-w-0 flex-1 font-semibold">{appTitle ?? 'Settings'}</div>
        )}
      </div>
      {pageTitle}
      <div className="p-3">
        <Input
          aria-label="Search settings"
          placeholder="Search settings…"
          value={query}
          onChange={event => {
            setQuery(event.target.value);
          }}
        />
        <nav aria-label="Settings categories" className="mt-4 flex flex-col gap-1">
          {filterSettingsCategories(query).map(item => {
            const Icon = icons[item.id];
            return (
              <Button
                key={item.id}
                variant={category === item.id ? 'secondary' : 'ghost'}
                className="w-full justify-start"
                aria-current={category === item.id ? 'page' : undefined}
                onClick={() => {
                  onSelectCategory(item.id);
                  setOpen(false);
                }}
              >
                <Icon />
                {item.label}
              </Button>
            );
          })}
        </nav>
      </div>
    </>
  );
  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-background text-foreground">
      <aside className="hidden w-[260px] shrink-0 overflow-y-auto border-0 border-r border-solid border-border min-[900px]:block">
        {drawerContent(false)}
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          className="w-[260px]"
          style={{ top: floatingDrawerTopPadding, height: `calc(100% - ${floatingDrawerTopPadding}px)` }}
          aria-describedby={undefined}
        >
          <div className="min-h-0 flex-1 overflow-y-auto">{drawerContent(true)}</div>
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 px-2" style={{ height: PANEL_HEADER_HEIGHT }}>
          {onBack === undefined ? null : (
            <Button variant="ghost" size="icon" aria-label="Back to app" onClick={onBack}>
              <ArrowLeft />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="min-[900px]:hidden"
            aria-label="Settings categories"
            onClick={() => {
              setOpen(true);
            }}
          >
            <Menu />
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{settingsCategoryLabel(category)}</h1>
          <RestoreUserSettingsDefaultsControl />
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-4 py-6 min-[900px]:px-6">
          <div className="mx-auto max-w-[900px]">
            <UserSettingsLoadFailureAlert sx={{ mb: 2 }} />
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
