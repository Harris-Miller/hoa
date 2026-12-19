import { ComposerChromeChip } from './ComposerChromeChip.tsx';

const meta = { title: 'Prompt Composer/ComposerChromeChip' };
export default meta;

export const States = () => (
  <div className="flex items-center gap-2">
    <ComposerChromeChip>Interactive</ComposerChromeChip>
    <ComposerChromeChip aria-expanded>Open</ComposerChromeChip>
    <ComposerChromeChip disabled>Disabled</ComposerChromeChip>
    <ComposerChromeChip interactive={false}>Inert</ComposerChromeChip>
    <ComposerChromeChip disabled interactive={false}>
      Inert, disabled
    </ComposerChromeChip>
  </div>
);
