import type { Workstream } from '@lib/ui';
import { Button } from '@lib/ui/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@lib/ui/ui/dialog';
import { Input } from '@lib/ui/ui/input';
import { Label } from '@lib/ui/ui/label';
import { useState } from 'react';
import type { FC } from 'react';

/** Create a Workstream, or (with `workstream`) rename it. */
export const WorkstreamDialog: FC<{
  readonly onClose: () => void;
  readonly onSubmit: (name: string) => void;
  readonly workstream?: Workstream;
}> = ({ onClose, onSubmit, workstream }) => {
  const [name, setName] = useState(workstream?.name ?? '');
  return (
    <Dialog
      onOpenChange={open => {
        if (!open) onClose();
      }}
      open
    >
      <DialogContent className="sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{workstream === undefined ? 'New Workstream' : 'Rename Workstream'}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor="workstream-name">Name</Label>
          <Input
            autoFocus
            id="workstream-name"
            onChange={event => {
              setName(event.target.value);
            }}
            value={name}
          />
        </div>
        <DialogFooter>
          <Button onClick={onClose} variant="outline">
            Cancel
          </Button>
          <Button
            disabled={name.trim() === ''}
            onClick={() => {
              onSubmit(name.trim());
            }}
          >
            {workstream === undefined ? 'Create' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
