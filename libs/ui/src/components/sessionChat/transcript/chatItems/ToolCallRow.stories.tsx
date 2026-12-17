import { ToolCallRow } from './ToolCallRow.tsx';

const meta = { title: 'Components/ToolCallRow' };
export default meta;

const link = (segment: { readonly text: string }) => <span className="text-primary underline">{segment.text}</span>;

export const States = () => (
  <div className="flex max-w-xl flex-col">
    <ToolCallRow
      renderLink={link}
      resultText="export const a = 1;"
      status="completed"
      title={[{ text: 'Read ' }, { href: '/src/a.ts', text: 'a.ts' }]}
      toolKind="read"
    />
    <ToolCallRow
      command="pnpm test"
      renderLink={link}
      status="in_progress"
      title={[{ text: 'Run tests' }]}
      toolKind="execute"
    />
    <ToolCallRow
      command="pnpm build"
      renderLink={link}
      resultText="error TS2322"
      status="failed"
      title={[{ text: 'Build' }]}
      toolKind="execute"
    />
    <ToolCallRow preview renderLink={link} status="pending" title={[{ text: 'Preview only' }]} />
  </div>
);
