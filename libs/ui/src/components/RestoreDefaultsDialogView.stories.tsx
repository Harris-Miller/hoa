import { RestoreDefaultsDialogView } from './RestoreDefaultsDialogView.tsx';

const meta = { title: 'Settings/RestoreDefaultsDialogView' };
export default meta;

export const Confirm = () => <RestoreDefaultsDialogView onCancel={() => undefined} onConfirm={() => undefined} open />;
