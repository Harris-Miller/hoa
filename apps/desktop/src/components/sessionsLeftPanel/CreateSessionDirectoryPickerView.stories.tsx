import { createRef } from 'react';

import { CreateSessionDirectoryPickerView } from './CreateSessionDirectoryPickerView.tsx';

const meta = { title: 'Projects/CreateSessionDirectoryPickerView' };
export default meta;

const noop = () => undefined;
const base = {
  allowWorkspaceFile: true,
  canConfirm: true,
  canGoParent: true,
  confirmLabel: 'Select',
  error: undefined,
  focusedIndex: 1,
  inputRef: createRef<HTMLInputElement>(),
  inputValue: '~/Projects/',
  loading: false,
  onClose: noop,
  onConfirm: noop,
  onInputChange: noop,
  onKeyDown: noop,
  onOpenFinder: noop,
  onOpenWorkspaceFile: noop,
  onParent: noop,
  onRowHover: noop,
  onSelectRow: noop,
  onShowHiddenChange: noop,
  rows: ['..', 'agent-orchestrator', 'notes', 'website'],
  showHidden: false,
  showHiddenShortcutLabel: '⌘.',
};

export const Browsing = () => <CreateSessionDirectoryPickerView {...base} />;
export const ShowingHidden = () => (
  <CreateSessionDirectoryPickerView {...base} rows={['.git', '.config', 'src']} showHidden />
);
export const Loading = () => <CreateSessionDirectoryPickerView {...base} canConfirm={false} loading rows={[]} />;
export const Empty = () => <CreateSessionDirectoryPickerView {...base} rows={[]} />;
export const Failed = () => <CreateSessionDirectoryPickerView {...base} error="Permission denied: /root" rows={[]} />;
export const PlainDirectoryOnly = () => <CreateSessionDirectoryPickerView {...base} allowWorkspaceFile={false} />;
