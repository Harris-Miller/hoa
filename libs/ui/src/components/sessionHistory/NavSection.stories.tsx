import { Folder, FolderOpen, Pin, SquarePen } from 'lucide-react';
import { useState } from 'react';

import { Button } from '#ui/button';

import { NavSection } from './NavSection.tsx';

const meta = { title: 'Session History/NavSection' };
export default meta;

const Row = ({ children }: { children: string }) => <div className="px-2 py-1 text-xs">{children}</div>;

export const States = () => {
  const [expanded, setExpanded] = useState(true);
  return (
    <div className="flex w-80 flex-col gap-2">
      <NavSection expanded={expanded} heading="Pinned" icon={<Pin className="size-4" />} onExpandedChange={setExpanded}>
        <Row>First pinned session</Row>
        <Row>Second pinned session</Row>
      </NavSection>
      <NavSection
        actions={
          <Button aria-label="Create session" size="icon-xs" variant="ghost">
            <SquarePen aria-hidden />
          </Button>
        }
        expanded
        heading="agent-orchestrator"
        icon={<FolderOpen className="size-3.5" />}
        onExpandedChange={() => undefined}
      >
        <Row>A session</Row>
      </NavSection>
      <NavSection
        dimmed
        expanded={false}
        heading="An archived project"
        icon={<Folder className="size-3.5" />}
        onExpandedChange={() => undefined}
      >
        <Row>Hidden while collapsed</Row>
      </NavSection>
    </div>
  );
};
