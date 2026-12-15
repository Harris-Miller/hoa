import { NewProjectDialogView } from './NewProjectDialogView.tsx';

const meta = { title: 'Projects/NewProjectDialogView' };
export default meta;

const noop = () => undefined;
const base = {
  busy: false,
  canEditDirectories: true,
  directories: [],
  folder: undefined,
  name: '',
  onChooseFolder: noop,
  onChooseWorkspaceFile: noop,
  onClose: noop,
  onCreate: noop,
  onEditDirectories: noop,
  onNameChange: noop,
  onUnarchive: noop,
  open: true,
  refusal: undefined,
};

export const Empty = () => <NewProjectDialogView {...base} />;

export const Filled = () => (
  <NewProjectDialogView {...base} directories={['/work/shared', '/work/docs']} folder="/work/app" name="app" />
);

export const RefusedArchived = () => (
  <NewProjectDialogView
    {...base}
    folder="/work/app"
    name="app"
    refusal={{
      archived: true,
      message: 'An archived Project with this folder and these Additional directories already exists.',
    }}
  />
);
