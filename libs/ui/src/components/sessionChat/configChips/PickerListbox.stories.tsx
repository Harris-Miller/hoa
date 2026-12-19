import { PickerListbox, PickerOption } from './PickerListbox.tsx';

const meta = { title: 'Prompt Composer/Picker listbox' };
export default meta;

const noop = () => undefined;

export const Default = () => (
  <PickerListbox aria-label="Models" className="w-64 p-1">
    <PickerOption label="Sonnet" onSelect={noop} selected />
    <PickerOption label="Opus" onSelect={noop} recommended selected={false} />
    <PickerOption label="Haiku" onSelect={noop} selected={false} unavailable />
  </PickerListbox>
);
