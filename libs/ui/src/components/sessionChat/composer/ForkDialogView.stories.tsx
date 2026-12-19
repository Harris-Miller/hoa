import { ForkDialogView } from './ForkDialogView.tsx';

const meta = { title: 'Prompt Composer/ForkDialogView' };
export default meta;

export const NoDirectories = () => (
  <ForkDialogView
    directoriesLabel="Additional directories"
    onCancel={() => undefined}
    onConfirm={() => undefined}
    onEditDirectories={() => undefined}
    open
  />
);

export const WithDirectories = () => (
  <ForkDialogView
    directoriesLabel="+2 directories"
    onCancel={() => undefined}
    onConfirm={() => undefined}
    onEditDirectories={() => undefined}
    open
  />
);
