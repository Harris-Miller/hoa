import { Button } from '#ui/button';

import { DiagnosticEntry, DiagnosticPre } from './DiagnosticEntry.tsx';

const meta = { title: 'Developer/DiagnosticEntry' };
export default meta;

const json = JSON.stringify({ direction: 'sent', message: { method: 'session/prompt' } }, null, 2);

export const Collapsed = () => (
  <DiagnosticEntry title="[Claude] session/prompt">
    <DiagnosticPre>{json}</DiagnosticPre>
  </DiagnosticEntry>
);

export const Open = () => (
  <DiagnosticEntry open title="[Claude] session/prompt">
    <DiagnosticPre>{json}</DiagnosticPre>
  </DiagnosticEntry>
);

export const WithAction = () => (
  <DiagnosticEntry
    action={
      <Button size="sm" variant="ghost">
        copy
      </Button>
    }
    title="[Claude] session/prompt"
  >
    <DiagnosticPre>{json}</DiagnosticPre>
  </DiagnosticEntry>
);
