import { useState } from 'react';
import type { FC } from 'react';

import { AdditionalDirectoriesDialogView } from './AdditionalDirectoriesDialogView.tsx';
import { useDirectoryPicker } from './DirectoryPickerContext.tsx';
import { useNestedModal } from './useNestedModal.ts';

/**
 * Edits a list of Additional directories: remove entries, and add through the host's directory picker when it has one.
 * The caller decides where Save writes it. `facts` are read-only context lines (a session's cwd and Workspace file).
 * The dialog hides while the host picker is up (the picker is a separate modal), then returns with its list.
 */
export const AdditionalDirectoriesDialog: FC<{
  readonly description: string;
  readonly facts?: readonly { readonly label: string; readonly value: string }[];
  readonly initial: readonly string[];
  readonly onClose: () => void;
  /** Present when the list has something to go back to: the list "Reset to Project defaults" puts back (saved with Save). */
  readonly resetTo?: () => Promise<readonly string[]>;
  readonly onResetError?: (error: unknown) => void;
  readonly onSave: (directories: readonly string[]) => void;
  readonly title: string;
}> = ({ description, facts, initial, onClose, onSave, resetTo, onResetError, title }) => {
  const renderPicker = useDirectoryPicker();
  const [directories, setDirectories] = useState<readonly string[]>(initial);
  const picker = useNestedModal();
  const [resetting, setResetting] = useState(false);

  return (
    <>
      <AdditionalDirectoriesDialogView
        canAdd={renderPicker !== undefined}
        description={description}
        directories={directories}
        {...(facts === undefined ? {} : { facts })}
        addButtonRef={picker.opener('nested')}
        initialFocus={picker.initialFocus}
        onAdd={() => {
          picker.show('nested');
        }}
        onCancel={onClose}
        onRemove={directory => {
          setDirectories(current => current.filter(item => item !== directory));
        }}
        {...(resetTo === undefined
          ? {}
          : {
              onReset: () => {
                setResetting(true);
                resetTo()
                  .then(setDirectories)
                  .catch(onResetError)
                  .finally(() => {
                    setResetting(false);
                  });
              },
            })}
        onSave={() => {
          onSave(directories);
          onClose();
        }}
        open={!picker.hidden}
        resetting={resetting}
        title={title}
      />
      {picker.hidden && renderPicker !== undefined
        ? renderPicker({
            onClose: () => {
              picker.hide();
            },
            onSelect: directory => {
              setDirectories(current => (current.includes(directory) ? current : [...current, directory]));
            },
          })
        : null}
    </>
  );
};
