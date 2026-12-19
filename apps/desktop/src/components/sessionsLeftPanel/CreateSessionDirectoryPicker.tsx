import { useAtomValue } from '@effect/atom-react';
import { alwaysHiddenGlobsAtom, pickWorkspaceFile } from '@lib/ui';
import { listShallowDirectories } from '@lib/ui/fd-listing';
import { hostRunPromise } from '@lib/ui/host-runtime';
import { open as openDirectoryDialog } from '@tauri-apps/plugin-dialog';
import { Fzf } from 'fzf';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC, KeyboardEvent } from 'react';

import {
  joinDirectory,
  normalizeDirPath,
  PARENT_DIR_ENTRY,
  parentDirectory,
  resolveHomeDir,
  toTildeBrowsePrefix,
} from '../../acp/sessionDirectoryBrowser.ts';
import { CreateSessionDirectoryPickerView } from './CreateSessionDirectoryPickerView.tsx';

const showHiddenShortcutLabel = navigator.platform.toLowerCase().includes('mac') ? '⌘.' : 'Ctrl+.';

const errorMessage = (cause: unknown): string => {
  if (cause instanceof Error && cause.message.length > 0) {
    return cause.message;
  }
  if (typeof cause === 'object' && cause !== null && 'message' in cause && typeof cause.message === 'string') {
    return cause.message;
  }
  return String(cause);
};

/** Project picker: a directory, or "Open workspace file…" for a `.code-workspace` file. The caller owns what happens with the chosen Project path. */
export const CreateSessionDirectoryPicker: FC<{
  /** Offer "Open workspace file…" (a Project can be a Workspace file); off when picking a plain directory. Default on. */
  readonly allowWorkspaceFile?: boolean;
  /** Label of the confirm button ("Select" in the Composer, "Add Project" in the left panel). */
  readonly confirmLabel: string;
  readonly onClose: () => void;
  /** The chosen Project path: a directory, or a Workspace file. */
  readonly onSelectDirectory: (project: string) => void;
}> = ({ allowWorkspaceFile = true, confirmLabel, onClose, onSelectDirectory }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const alwaysHiddenGlobs = useAtomValue(alwaysHiddenGlobsAtom);
  const [homePath, setHomePath] = useState<string | undefined>(undefined);
  const [browsePath, setBrowsePath] = useState<string | undefined>(undefined);
  const [entries, setEntries] = useState<readonly string[]>([]);
  const [filter, setFilter] = useState('');
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [showHidden, setShowHidden] = useState(false);

  const pathPrefix =
    homePath !== undefined && browsePath !== undefined ? toTildeBrowsePrefix(browsePath, homePath) : '';
  const inputValue = `${pathPrefix}${filter}`;

  const visibleRows = useMemo(() => {
    const atHome = homePath !== undefined && browsePath !== undefined && browsePath === homePath;
    const showParent = !atHome && filter.length === 0;
    const filtered = filter.length === 0 ? [...entries] : new Fzf(entries).find(filter).map(result => result.item);
    return showParent ? [PARENT_DIR_ENTRY, ...filtered] : filtered;
  }, [browsePath, entries, filter, homePath]);

  const clampedFocus = visibleRows.length === 0 ? 0 : Math.min(focusedIndex, visibleRows.length - 1);

  useEffect(() => {
    const abort = new AbortController();

    hostRunPromise(resolveHomeDir())
      .then(async home => {
        const normalizedHome = normalizeDirPath(home);
        const dirs = await hostRunPromise(listShallowDirectories(normalizedHome, false, alwaysHiddenGlobs));
        if (abort.signal.aborted) {
          return;
        }
        setHomePath(normalizedHome);
        setBrowsePath(normalizedHome);
        setEntries(dirs);
        setFocusedIndex(0);
        setShowHidden(false);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (abort.signal.aborted) {
          return;
        }
        setError(errorMessage(cause));
        setLoading(false);
      });

    return () => {
      abort.abort();
    };
  }, [alwaysHiddenGlobs]);

  const loadDirectory = (nextPath: string, nextShowHidden: boolean = showHidden) => {
    setLoading(true);
    setError(undefined);
    setFilter('');
    hostRunPromise(listShallowDirectories(nextPath, nextShowHidden, alwaysHiddenGlobs))
      .then(dirs => {
        setBrowsePath(nextPath);
        setEntries(dirs);
        setFocusedIndex(0);
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause));
      })
      .finally(() => {
        setLoading(false);
        inputRef.current?.focus();
      });
  };

  const setShowHiddenAndReload = (next: boolean) => {
    setShowHidden(next);
    if (browsePath !== undefined) {
      loadDirectory(browsePath, next);
    }
  };

  const navigateParent = () => {
    if (browsePath === undefined || homePath === undefined || browsePath === homePath) {
      return;
    }
    hostRunPromise(parentDirectory(browsePath))
      .then(parent => {
        loadDirectory(parent);
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause));
      });
  };

  const selectRow = (name: string) => {
    if (browsePath === undefined) {
      return;
    }
    if (name === PARENT_DIR_ENTRY) {
      navigateParent();
      return;
    }
    hostRunPromise(joinDirectory(browsePath, name))
      .then(next => {
        loadDirectory(next);
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause));
      });
  };

  const confirmBrowsePath = () => {
    if (browsePath === undefined) {
      return;
    }
    onSelectDirectory(browsePath);
    onClose();
  };

  /** Workspace file: handed to the caller like a directory; it is the caller that resolves it to a Project. */
  const openWorkspaceFile = () => {
    hostRunPromise(pickWorkspaceFile)
      .then(picked => {
        if (picked === undefined) {
          return;
        }
        onSelectDirectory(picked);
        onClose();
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause));
      });
  };

  const openFinder = () => {
    openDirectoryDialog({ directory: true, multiple: false })
      .then(selected => {
        if (typeof selected !== 'string') {
          return;
        }
        loadDirectory(normalizeDirPath(selected));
      })
      .catch(() => undefined);
  };

  const onInputChange = (value: string) => {
    if (pathPrefix.length > 0 && value.startsWith(pathPrefix)) {
      setFilter(value.slice(pathPrefix.length));
    } else {
      setFilter(value);
    }
    setFocusedIndex(0);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === '.' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      setShowHiddenAndReload(!showHidden);
      return;
    }

    // Navigation keys belong to the path input; on a focused button, Enter/Backspace must keep their own meaning.
    if (event.target !== inputRef.current) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setFocusedIndex(index => (visibleRows.length === 0 ? 0 : Math.min(index + 1, visibleRows.length - 1)));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setFocusedIndex(index => Math.max(index - 1, 0));
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      const selected = visibleRows.at(clampedFocus);
      if (selected !== undefined) {
        selectRow(selected);
      }
      return;
    }

    if (event.key === 'Backspace' && filter.length === 0 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      navigateParent();
    }
  };

  return (
    <CreateSessionDirectoryPickerView
      allowWorkspaceFile={allowWorkspaceFile}
      canConfirm={browsePath !== undefined}
      canGoParent={browsePath !== undefined && homePath !== undefined && browsePath !== homePath}
      confirmLabel={confirmLabel}
      error={error}
      focusedIndex={clampedFocus}
      inputRef={inputRef}
      inputValue={inputValue}
      loading={loading}
      onClose={onClose}
      onConfirm={confirmBrowsePath}
      onInputChange={onInputChange}
      onKeyDown={onKeyDown}
      onOpenFinder={openFinder}
      onOpenWorkspaceFile={openWorkspaceFile}
      onParent={navigateParent}
      onRowHover={setFocusedIndex}
      onSelectRow={selectRow}
      onShowHiddenChange={setShowHiddenAndReload}
      rows={visibleRows}
      showHidden={showHidden}
      showHiddenShortcutLabel={showHiddenShortcutLabel}
    />
  );
};
