import { HandoffMarkerRow } from './HandoffMarkerView.tsx';

const meta = { title: 'Components/HandoffMarkerRow' };
export default meta;

export const States = () => (
  <div className="flex max-w-xl flex-col gap-2">
    <HandoffMarkerRow document="Goal: finish the migration." />
    <HandoffMarkerRow
      document="Goal: finish the migration."
      lineageLink={<span className="text-sm text-primary underline">New session</span>}
    />
  </div>
);
