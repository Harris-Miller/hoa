import { Button } from '#ui/button';

import { HandoffModalView } from './HandoffModalView.tsx';

const meta = { title: 'Prompt Composer/HandoffModalView' };
export default meta;

const noop = () => undefined;

const PROJECTS = [
  { label: 'main (current)', value: 'main' },
  { label: 'other', value: 'other' },
  { archived: true, label: 'old (archived)', value: 'old' },
  { label: 'Add Project…', value: 'add' },
];

const Base = (props: Partial<Parameters<typeof HandoffModalView>[0]>) => (
  <HandoffModalView
    background={false}
    canConfirm
    configRow={
      <Button size="sm" variant="outline">
        Codex
      </Button>
    }
    confirmingReplace={false}
    isModeUnavailable={() => false}
    mode="continue"
    onBackgroundChange={noop}
    onCancel={noop}
    onConfirm={noop}
    onDiscardAndStart={noop}
    onEditDirectories={noop}
    onKeepRetry={noop}
    onModeChange={noop}
    onPlanFileChange={noop}
    onProjectChange={noop}
    onSeedTextChange={noop}
    open
    planFile=""
    project="main"
    projectItems={PROJECTS}
    seedText="Continue where the previous session left off."
    {...props}
  />
);

export const Default = () => <Base />;

export const WithDirectories = () => <Base directoriesLabel="+2 directories" />;

export const ImplementPlan = () => <Base mode="implement_plan" planFile="plans/next.md" />;

export const HubUnavailable = () => (
  <Base hubUnavailableReason="The MCP hub is not running" isModeUnavailable={mode => mode !== 'continue'} />
);

export const ConfirmingReplace = () => <Base confirmingReplace />;
