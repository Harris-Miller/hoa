/**
 * Specimen catalog for visual theme review (issue #163), built from the shadcn / Base UI controls.
 * Renders under the active Theme preference — no in-tab theme switcher.
 */
import { ChevronDown, Search, Settings } from 'lucide-react';
import { useState } from 'react';
import type { FC, ReactNode } from 'react';

import { Alert, AlertDescription } from '#ui/alert';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Checkbox } from '#ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#ui/dropdown-menu';
import { Input } from '#ui/input';
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '#ui/item';
import { Progress } from '#ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#ui/select';
import { Separator } from '#ui/separator';
import { Spinner } from '#ui/spinner';
import { Switch } from '#ui/switch';
import { Tabs, TabsList, TabsTrigger } from '#ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

import { FONT_FAMILY_MONO } from '../../theme/tokens.ts';
import { FieldLabel } from '../FieldLabel.tsx';

const Section: FC<{ readonly children: ReactNode; readonly title: string }> = ({ children, title }) => (
  <section className="mb-8">
    <h3 className="mb-3 text-base font-semibold">{title}</h3>
    {children}
  </section>
);

const SpecimenRow: FC<{ readonly children: ReactNode; readonly label?: string }> = ({ children, label }) => (
  <div className="mb-3 flex flex-wrap items-center gap-3">
    {label !== undefined ? <span className="min-w-22 text-xs text-muted-foreground">{label}</span> : null}
    {children}
  </div>
);

const LAUNCH_TARGETS = [
  { label: 'All', value: 'all' },
  { label: 'Codex', value: 'codex' },
  { label: 'Claude', value: 'claude' },
];

export const ThemePlaygroundTab: FC = () => {
  const [selectValue, setSelectValue] = useState('all');
  const [tab, setTab] = useState('rpc');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [checked, setChecked] = useState(true);
  const [switched, setSwitched] = useState(true);

  return (
    <div className="mx-auto max-w-240 px-4 py-6">
      <Alert className="mb-6" variant="info">
        <AlertDescription>
          Specimen catalog under shared chrome. Palette follows active Theme preference. No in-page theme switcher.
        </AlertDescription>
      </Alert>

      <Section title="Typography">
        <h1 className="text-2xl font-semibold">Heading 1</h1>
        <h2 className="text-xl font-semibold">Heading 2</h2>
        <h3 className="text-base font-semibold">Heading 3</h3>
        <p className="text-sm">Body — The quick brown fox jumps over the lazy dog.</p>
        <p className="text-sm text-muted-foreground">Secondary density copy.</p>
        <p className="text-xs">Caption</p>
        <p className="mt-2 text-sm" style={{ fontFamily: FONT_FAMILY_MONO }}>
          monospace — SF Mono / Menlo / Consolas
        </p>
      </Section>

      <Section title="Button">
        <SpecimenRow label="default">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button disabled>Disabled</Button>
          <Button size="sm">Small</Button>
          <Button variant="destructive">Destructive</Button>
        </SpecimenRow>
        <SpecimenRow label="outline">
          <Button variant="outline">Outline</Button>
          <Button disabled variant="outline">
            Disabled
          </Button>
          <Button size="sm" variant="outline">
            Small
          </Button>
        </SpecimenRow>
        <SpecimenRow label="ghost / link">
          <Button variant="ghost">Ghost</Button>
          <Button variant="link">Link</Button>
        </SpecimenRow>
        <SpecimenRow label="icon">
          <Button aria-label="settings" size="icon" variant="outline">
            <Settings />
          </Button>
          <Button aria-label="settings small" size="icon-sm" variant="outline">
            <Settings />
          </Button>
        </SpecimenRow>
      </Section>

      <Section title="Badge">
        <SpecimenRow>
          <Badge variant="secondary">Default</Badge>
          <Badge>Primary</Badge>
          <Badge variant="success">Success</Badge>
          <Badge variant="warning">Warning</Badge>
          <Badge variant="destructive">Error</Badge>
          <Badge variant="outline">Outline</Badge>
        </SpecimenRow>
      </Section>

      <Section title="Alert">
        <div className="flex flex-col gap-2">
          <Alert variant="info">
            <AlertDescription>Info</AlertDescription>
          </Alert>
          <Alert variant="success">
            <AlertDescription>Success</AlertDescription>
          </Alert>
          <Alert variant="warning">
            <AlertDescription>Warning</AlertDescription>
          </Alert>
          <Alert variant="destructive">
            <AlertDescription>Error</AlertDescription>
          </Alert>
        </div>
      </Section>

      <Section title="Input / Select (left labels)">
        <div className="flex flex-col gap-3">
          <FieldLabel htmlFor="theme-playground-text" label="Name">
            <Input className="min-w-50" id="theme-playground-text" placeholder="Placeholder" />
          </FieldLabel>
          <FieldLabel htmlFor="theme-playground-search" label="Search">
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute start-2 top-2 size-4 text-muted-foreground" />
              <Input className="min-w-50 ps-8" id="theme-playground-search" placeholder="Filter…" />
            </div>
          </FieldLabel>
          <FieldLabel htmlFor="theme-playground-helper" label="With help">
            <div>
              <Input
                aria-describedby="theme-playground-helper-text"
                className="min-w-50"
                id="theme-playground-helper"
              />
              <p className="mt-1 text-xs text-muted-foreground" id="theme-playground-helper-text">
                Helper sits under the control
              </p>
            </div>
          </FieldLabel>
          <FieldLabel id="theme-playground-select-label" label="Launch target">
            <Select
              items={LAUNCH_TARGETS}
              onValueChange={value => {
                if (value !== null) setSelectValue(value);
              }}
              value={selectValue}
            >
              <SelectTrigger aria-labelledby="theme-playground-select-label" className="min-w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LAUNCH_TARGETS.map(target => (
                  <SelectItem key={target.value} value={target.value}>
                    {target.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldLabel>
        </div>
      </Section>

      <Section title="Checkbox / Switch">
        <SpecimenRow>
          <FieldLabel htmlFor="theme-playground-checkbox" label="Checkbox">
            <Checkbox checked={checked} id="theme-playground-checkbox" onCheckedChange={setChecked} />
          </FieldLabel>
          <FieldLabel htmlFor="theme-playground-switch" label="Switch">
            <Switch checked={switched} id="theme-playground-switch" onCheckedChange={setSwitched} />
          </FieldLabel>
          <FieldLabel htmlFor="theme-playground-disabled" label="Disabled">
            <Checkbox disabled id="theme-playground-disabled" />
          </FieldLabel>
        </SpecimenRow>
      </Section>

      <Section title="Tabs">
        <Tabs
          onValueChange={value => {
            setTab(String(value));
          }}
          value={tab}
        >
          <TabsList>
            <TabsTrigger value="rpc">RPC wire</TabsTrigger>
            <TabsTrigger value="session">Session State</TabsTrigger>
            <TabsTrigger value="playground">Playground</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="mt-2 text-sm text-muted-foreground">Active tab: {tab}</p>
      </Section>

      <Section title="List row density">
        <ItemGroup className="max-w-80 gap-0 rounded-lg border" data-testid="list-specimen">
          <Item aria-current="true" className="bg-accent text-accent-foreground" data-selected="true" size="sm">
            <ItemMedia variant="icon">
              <Settings aria-hidden />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>Selected row</ItemTitle>
              <ItemDescription>Secondary line</ItemDescription>
            </ItemContent>
          </Item>
          <Item size="sm">
            <ItemMedia variant="icon">
              <Search aria-hidden />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>Default row</ItemTitle>
            </ItemContent>
          </Item>
        </ItemGroup>
      </Section>

      <Section title="Menu density">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Menu item one</DropdownMenuItem>
            <DropdownMenuItem>Menu item two</DropdownMenuItem>
            <Separator className="my-1" />
            <DropdownMenuItem>Destructive</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Section>

      <Section title="Collapsible">
        <div className="flex flex-col gap-2">
          <Collapsible className="rounded-lg border" defaultOpen>
            <CollapsibleTrigger className="flex w-full items-center justify-between px-3 py-2 text-sm">
              Folder group
              <ChevronDown aria-hidden className="size-4" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <p className="px-3 pb-3 text-sm text-muted-foreground">Expanded details.</p>
            </CollapsibleContent>
          </Collapsible>
          <Collapsible className="rounded-lg border">
            <CollapsibleTrigger className="flex w-full items-center justify-between px-3 py-2 text-sm">
              Collapsed
              <ChevronDown aria-hidden className="size-4" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <p className="px-3 pb-3 text-sm">Details</p>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </Section>

      <Section title="Progress / Spinner / Skeleton">
        <SpecimenRow label="linear">
          <Progress aria-label="Specimen progress" className="max-w-70 flex-1" value={62} />
        </SpecimenRow>
        <SpecimenRow label="spinner">
          <Spinner className="size-5" />
          <Spinner className="size-7" />
        </SpecimenRow>
        <SpecimenRow label="skeleton">
          <div className="h-7 w-45 animate-pulse rounded-lg bg-muted" />
          <div className="size-7 animate-pulse rounded-full bg-muted" />
        </SpecimenRow>
      </Section>

      <Section title="Table">
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-start">
                <th className="px-3 py-1.5 text-start font-medium">Name</th>
                <th className="px-3 py-1.5 text-start font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr className="hover:bg-muted/50">
                <td className="px-3 py-1.5">session-1</td>
                <td className="px-3 py-1.5">idle</td>
              </tr>
              <tr className="hover:bg-muted/50">
                <td className="px-3 py-1.5">session-2</td>
                <td className="px-3 py-1.5">running</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Card / Tooltip / Dialog">
        <SpecimenRow>
          <div className="rounded-lg border p-3 text-sm">Outlined card</div>
          <Tooltip>
            <TooltipTrigger render={<Button size="sm" variant="outline" />}>Hover me</TooltipTrigger>
            <TooltipContent>Tooltip specimen</TooltipContent>
          </Tooltip>
          <Button
            onClick={() => {
              setDialogOpen(true);
            }}
            size="sm"
          >
            Open dialog
          </Button>
        </SpecimenRow>
        <Dialog onOpenChange={setDialogOpen} open={dialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete session?</DialogTitle>
              <DialogDescription>Dialog header, body and footer spacing for the chrome pass.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                onClick={() => {
                  setDialogOpen(false);
                }}
                variant="outline"
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  setDialogOpen(false);
                }}
                variant="destructive"
              >
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Section>
    </div>
  );
};
