import { Input } from '#ui/input';

import { FieldLabel } from './FieldLabel.tsx';

const meta = { title: 'Forms/FieldLabel' };
export default meta;

export const Inline = () => (
  <FieldLabel htmlFor="field-label-inline" label="Name">
    <Input className="w-48" id="field-label-inline" />
  </FieldLabel>
);

export const FullWidth = () => (
  <FieldLabel fullWidth htmlFor="field-label-full" label="Working directory">
    <Input id="field-label-full" />
  </FieldLabel>
);
