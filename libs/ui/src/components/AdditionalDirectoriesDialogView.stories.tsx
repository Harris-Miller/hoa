import { AdditionalDirectoriesDialogView } from './AdditionalDirectoriesDialogView.tsx';

const meta = { title: 'Dialogs/AdditionalDirectoriesDialogView' };
export default meta;

const base = {
  canAdd: true,
  description: 'Directories the agent may use besides the first folder.',
  onAdd: () => undefined,
  onCancel: () => undefined,
  onRemove: () => undefined,
  onSave: () => undefined,
  open: true,
  resetting: false,
  title: 'Additional directories',
};

export const Empty = () => <AdditionalDirectoriesDialogView {...base} directories={[]} />;

export const WithDirectoriesAndFacts = () => (
  <AdditionalDirectoriesDialogView
    {...base}
    directories={['/work/shared', '/work/docs']}
    facts={[
      { label: 'Session cwd', value: '/work/app' },
      { label: 'Workspace file', value: '/work/app.code-workspace' },
    ]}
    onReset={() => undefined}
  />
);

export const Resetting = () => (
  <AdditionalDirectoriesDialogView {...base} directories={['/work/shared']} onReset={() => undefined} resetting />
);

export const RemoveOnly = () => (
  <AdditionalDirectoriesDialogView {...base} canAdd={false} directories={['/work/shared']} />
);
