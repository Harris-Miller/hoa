import type { ComponentProps, FC, ReactNode, Ref } from 'react';

import { Button } from '#ui/button';
import { Checkbox } from '#ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';
import { Input } from '#ui/input';
import { Label } from '#ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#ui/select';
import { Textarea } from '#ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';

import { HANDOFF_MODE_DEFINITIONS, isHandoffMode, VISIBLE_HANDOFF_MODES } from '../../../host/handoffMode.ts';
import type { HandoffMode } from '../../../host/handoffMode.ts';

export type HandoffProjectItem = {
  readonly archived?: boolean;
  readonly label: string;
  readonly value: string;
};

/** Presentational Handoff form; `HandoffModal` owns the state, the Config row and the nested editor / picker. */
export const HandoffModalView: FC<{
  readonly background: boolean;
  readonly canConfirm: boolean;
  /** The agent and Config chip row. */
  readonly configRow: ReactNode;
  /** True while the "Discard the saved Handoff?" confirmation is up. */
  readonly confirmingReplace: boolean;
  /** Label of the target-only directories button; absent where directories do not apply. */
  readonly directoriesLabel?: string;
  readonly directoriesButtonRef?: Ref<HTMLButtonElement>;
  /** Why the MCP hub is unavailable: the modes that prompt the source session are disabled. */
  readonly hubUnavailableReason?: string;
  readonly initialFocus?: ComponentProps<typeof DialogContent>['initialFocus'];
  readonly isModeUnavailable: (mode: HandoffMode) => boolean;
  readonly mode: HandoffMode;
  readonly onBackgroundChange: (background: boolean) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly onDiscardAndStart: () => void;
  readonly onEditDirectories: () => void;
  readonly onKeepRetry: () => void;
  readonly onModeChange: (mode: HandoffMode) => void;
  readonly onPlanFileChange: (planFile: string) => void;
  readonly onProjectChange: (project: string) => void;
  readonly onSeedTextChange: (seedText: string) => void;
  /** False while a nested editor or host picker is up, so Base UI's focus trap does not fight it. */
  readonly open: boolean;
  readonly planFile: string;
  readonly project: string;
  readonly projectItems: readonly HandoffProjectItem[];
  readonly projectTriggerRef?: Ref<HTMLButtonElement>;
  readonly seedText: string;
}> = ({
  background,
  canConfirm,
  configRow,
  confirmingReplace,
  directoriesButtonRef,
  directoriesLabel,
  hubUnavailableReason,
  initialFocus,
  isModeUnavailable,
  mode,
  onBackgroundChange,
  onCancel,
  onConfirm,
  onDiscardAndStart,
  onEditDirectories,
  onKeepRetry,
  onModeChange,
  onPlanFileChange,
  onProjectChange,
  onSeedTextChange,
  open,
  planFile,
  project,
  projectItems,
  projectTriggerRef,
  seedText,
}) => (
  <Dialog
    onOpenChange={next => {
      if (!next) onCancel();
    }}
    open={open}
  >
    <DialogContent
      className="min-h-0 max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl"
      {...(initialFocus === undefined ? {} : { initialFocus })}
      showCloseButton={false}
    >
      <DialogHeader>
        <DialogTitle>Handoff</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <ToggleGroup
          aria-label="Handoff mode"
          onValueChange={values => {
            const [next] = values;
            if (next !== undefined && isHandoffMode(next)) {
              onModeChange(next);
            }
          }}
          size="sm"
          value={[mode]}
          variant="outline"
        >
          {VISIBLE_HANDOFF_MODES.map(candidate => (
            <ToggleGroupItem disabled={isModeUnavailable(candidate)} key={candidate} value={candidate}>
              {HANDOFF_MODE_DEFINITIONS[candidate].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {hubUnavailableReason === undefined ? null : (
          <DialogDescription className="text-xs">
            Modes that ask this session for a handoff document are unavailable: {hubUnavailableReason}
          </DialogDescription>
        )}
        {mode === 'implement_plan' ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor="handoff-plan-file">Plan file</Label>
            <Input
              id="handoff-plan-file"
              onChange={event => {
                onPlanFileChange(event.target.value);
              }}
              value={planFile}
            />
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <Label htmlFor="handoff-seed-text">Seed text</Label>
          <Textarea
            id="handoff-seed-text"
            onChange={event => {
              onSeedTextChange(event.target.value);
            }}
            rows={3}
            value={seedText}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">{configRow}</div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="handoff-project">Project</Label>
            <Select
              items={[...projectItems]}
              onValueChange={value => {
                if (value !== null) onProjectChange(value);
              }}
              value={project}
            >
              <SelectTrigger className="min-w-50" id="handoff-project" ref={projectTriggerRef}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projectItems.map(item => (
                  <SelectItem disabled={item.archived === true} key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {directoriesLabel === undefined ? null : (
            <div className="flex items-center gap-1">
              <Button onClick={onEditDirectories} ref={directoriesButtonRef} size="sm" variant="ghost">
                {directoriesLabel}
              </Button>
              <span className="text-muted-foreground text-xs">For the new session only</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Checkbox
              checked={background}
              id="handoff-background"
              onCheckedChange={checked => {
                onBackgroundChange(checked);
              }}
            />
            <Label htmlFor="handoff-background">Run in background</Label>
          </div>
        </div>
      </div>
      <DialogFooter>
        <Button onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button disabled={!canConfirm} onClick={onConfirm}>
          Confirm
        </Button>
      </DialogFooter>
      <Dialog
        onOpenChange={next => {
          if (!next) onKeepRetry();
        }}
        open={confirmingReplace}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Discard the saved Handoff?</DialogTitle>
            <DialogDescription>
              This session has a failed Handoff waiting to be retried. Starting a new Handoff discards its saved
              document.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={onKeepRetry} variant="outline">
              Keep it
            </Button>
            <Button onClick={onDiscardAndStart} variant="destructive">
              Discard and start
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DialogContent>
  </Dialog>
);
