import { RegistryContext } from '@effect/atom-react';
import { useContext, useEffect, useState } from 'react';
import type { FC } from 'react';

import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Input } from '#ui/input';
import { Label } from '#ui/label';
import { Switch } from '#ui/switch';

import { installDevStateBridge, listAtoms } from '../../atoms/atomInspector.ts';
import type { AtomEntry, AtomNameOf } from '../../atoms/atomInspector.ts';
import { toJsonSafe } from '../../atoms/atomValue.ts';
import { writeTextToClipboard } from '../../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../../hostRuntime.ts';
import { atomValuePreview } from './atomValuePreview.ts';
import { AtomValueView } from './AtomValueView.tsx';
import { DiagnosticEntry } from './DiagnosticEntry.tsx';

const POLL_MS = 500;

/**
 * Current value of every Atom in the registry. Inert until the user enables it: the button installs the Dev state
 * bridge (`window.__HOA__`) and starts polling. Polling never subscribes, so it keeps no Atom alive.
 */
export const AtomsTab: FC<{
  readonly nameOf?: AtomNameOf;
  readonly onCopyError: (error: unknown) => void;
}> = ({ nameOf, onCopyError }) => {
  const registry = useContext(RegistryContext);
  const [enabled, setEnabled] = useState(() => window.__HOA__ !== undefined);
  const [entries, setEntries] = useState<readonly AtomEntry[]>(() => (enabled ? listAtoms(registry, nameOf) : []));
  const [filter, setFilter] = useState('');
  const [showInternal, setShowInternal] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const id = setInterval(() => {
      setEntries(listAtoms(registry, nameOf));
    }, POLL_MS);
    return () => {
      clearInterval(id);
    };
  }, [enabled, nameOf, registry]);

  if (!enabled) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">
          Reads every Atom in the registry and exposes them to MCP tools as <code>window.__HOA__</code>.
        </p>
        <Button
          onClick={() => {
            installDevStateBridge(registry, window, nameOf);
            setEntries(listAtoms(registry, nameOf));
            setEnabled(true);
          }}
          variant="outline"
        >
          Enable Atom inspector
        </Button>
      </div>
    );
  }

  const needle = filter.trim().toLowerCase();
  const eligible = showInternal ? entries : entries.filter(entry => !entry.internal);
  const shown = needle === '' ? eligible : eligible.filter(entry => entry.label.toLowerCase().includes(needle));

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 items-center gap-2">
        <Input
          aria-label="Filter atoms"
          className="w-56"
          onChange={event => {
            setFilter(event.target.value);
          }}
          placeholder="Filter atoms"
          value={filter}
        />
        <span className="text-xs text-muted-foreground">
          {shown.length} / {eligible.length} shown
        </span>
        <Switch checked={showInternal} id="atoms-show-internal" onCheckedChange={setShowInternal} size="sm" />
        <Label className="font-normal" htmlFor="atoms-show-internal">
          Show internal Atoms
        </Label>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
        {shown.map(entry => {
          const preview = entry.computed ? atomValuePreview(entry.value) : undefined;
          return (
            <DiagnosticEntry
              key={entry.label}
              onOpenChange={open => {
                setExpanded(current => {
                  const nextExpanded = new Set(current);
                  if (open) {
                    nextExpanded.add(entry.label);
                  } else {
                    nextExpanded.delete(entry.label);
                  }
                  return nextExpanded;
                });
              }}
              open={expanded.has(entry.label)}
              title={
                <>
                  <span>{entry.label}</span>
                  <Badge variant="outline">{entry.kind}</Badge>
                  {preview === undefined ? null : <span className="truncate text-muted-foreground">{preview}</span>}
                </>
              }
            >
              {entry.computed ? (
                <div className="flex flex-col items-start gap-2">
                  <AtomValueView value={entry.value} />
                  <Button
                    onClick={() => {
                      hostRunPromise(writeTextToClipboard(JSON.stringify(toJsonSafe(entry.value), null, 2))).catch(
                        onCopyError,
                      );
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    copy JSON
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Not computed yet.</p>
              )}
            </DiagnosticEntry>
          );
        })}
      </div>
    </div>
  );
};
