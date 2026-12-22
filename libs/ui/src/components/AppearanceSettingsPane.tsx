import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { CHAT_MARKDOWN_RENDERERS, CHAT_WIDTHS } from '@lib/hoa-home';
import type { FC } from 'react';

import { Label } from '#ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#ui/select';
import { Switch } from '#ui/switch';

import {
  chatWidthAtom,
  matchVscodeThemeAtom,
  paintedSlotAtom,
  setChatMarkdownRendererAtomFn,
  userSettingsAtom,
} from '../atoms/boundHarnessAtoms.ts';
import { hostThemeAtom } from '../atoms/theme.atoms.ts';
import type { ChatMarkdownRenderer, ChatWidth } from '../atoms/userSettings/userSettings.atoms.ts';
import { userSettingsEditsDisabled } from '../atoms/userSettings/userSettings.atoms.ts';
import { chatMarkdownRendererModeAtom } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import type { PaintedSlotSetting } from '../theme/themeId.ts';
import { isPaintedSlotSetting } from '../theme/themeSettings.ts';
import { SettingsRow, SettingsSection } from './SettingsSection.tsx';
import { ThemeSelect } from './ThemeSelect.tsx';

const CHAT_WIDTH_LABELS: Record<ChatWidth, string> = { comfortable: 'Comfortable', full: 'Full', wide: 'Wide' };

const CHAT_MARKDOWN_RENDERER_LABELS: Record<ChatMarkdownRenderer, string> = {
  default: 'Default',
  tanstack: 'TanStack',
};

const PAINTED_SLOT_LABELS: Record<PaintedSlotSetting, string> = {
  dark: 'Always dark',
  light: 'Always light',
  system: 'Use system',
};

/** Settings → Appearance: Light and Dark themes, Light or dark, Chat width, plus Match VS Code theme where the Host supplies a theme. */
export const AppearanceSettingsPane: FC = () => {
  const hostTheme = useAtomValue(hostThemeAtom);
  const matchVscodeTheme = useAtomValue(matchVscodeThemeAtom);
  const setMatchVscodeTheme = useAtomSet(matchVscodeThemeAtom);
  const paintedSlot = useAtomValue(paintedSlotAtom);
  const setPaintedSlot = useAtomSet(paintedSlotAtom);
  const chatWidth = useAtomValue(chatWidthAtom);
  const setChatWidth = useAtomSet(chatWidthAtom);
  const markdownRenderer = useAtomValue(chatMarkdownRendererModeAtom);
  const setMarkdownRenderer = useAtomSet(setChatMarkdownRendererAtomFn);
  const editsDisabled = userSettingsEditsDisabled(useAtomValue(userSettingsAtom));
  const hostThemeInUse = hostTheme !== undefined && matchVscodeTheme;

  return (
    <SettingsSection title="Appearance">
      <SettingsRow
        title="Light theme"
        description={
          hostThemeInUse
            ? 'Colors follow your VS Code theme. Turn off Match VS Code theme to choose one.'
            : 'The colors used when the app is light.'
        }
      >
        <ThemeSelect disabled={hostThemeInUse} slot="light" />
      </SettingsRow>
      <SettingsRow
        title="Dark theme"
        description={
          hostThemeInUse
            ? 'Colors follow your VS Code theme. Turn off Match VS Code theme to choose one.'
            : 'The colors used when the app is dark.'
        }
      >
        <ThemeSelect disabled={hostThemeInUse} slot="dark" />
      </SettingsRow>
      {hostTheme === undefined ? (
        <SettingsRow
          title="Light or dark"
          description="Always use the light theme, always use the dark theme, or follow your system setting."
        >
          <Select
            disabled={editsDisabled}
            value={paintedSlot}
            items={(['light', 'dark', 'system'] as const).map(value => ({ value, label: PAINTED_SLOT_LABELS[value] }))}
            onValueChange={value => {
              if (isPaintedSlotSetting(value)) setPaintedSlot(value);
            }}
          >
            <SelectTrigger aria-label="Light or dark">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(['light', 'dark', 'system'] as const).map(value => (
                <SelectItem key={value} value={value}>
                  {PAINTED_SLOT_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      ) : null}
      <SettingsRow
        title="Chat width"
        description="How wide the conversation and message box are. Comfortable keeps lines readable; Full uses the whole window."
      >
        <Select
          disabled={editsDisabled}
          value={chatWidth}
          items={CHAT_WIDTHS.map(value => ({ value, label: CHAT_WIDTH_LABELS[value] }))}
          onValueChange={value => {
            if (value !== null) setChatWidth(value);
          }}
        >
          <SelectTrigger aria-label="Chat width">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHAT_WIDTHS.map(value => (
              <SelectItem key={value} value={value}>
                {CHAT_WIDTH_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow
        title={<Label id="chat-markdown-renderer-label">Markdown renderer</Label>}
        description="How the conversation renders Markdown. TanStack shows your own messages as plain Markdown instead of chips, and differs from Default in details: setext headings, HTML entities, www. and email links, and single line breaks in your messages."
      >
        <Select
          disabled={editsDisabled}
          value={markdownRenderer}
          items={CHAT_MARKDOWN_RENDERERS.map(value => ({ value, label: CHAT_MARKDOWN_RENDERER_LABELS[value] }))}
          onValueChange={value => {
            if (value !== null) setMarkdownRenderer(value);
          }}
        >
          <SelectTrigger aria-labelledby="chat-markdown-renderer-label">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHAT_MARKDOWN_RENDERERS.map(value => (
              <SelectItem key={value} value={value}>
                {CHAT_MARKDOWN_RENDERER_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      {hostTheme === undefined ? null : (
        <SettingsRow
          title="Match VS Code theme"
          description="Use the colors and font of your active VS Code color theme, and follow it when you switch."
        >
          <Switch
            aria-label="Match VS Code theme"
            checked={matchVscodeTheme}
            disabled={editsDisabled}
            onCheckedChange={checked => {
              setMatchVscodeTheme(checked);
            }}
          />
        </SettingsRow>
      )}
    </SettingsSection>
  );
};
