import { VirtualSearchResults } from './VirtualSearchResults.tsx';

const meta = { title: 'Session History/VirtualSearchResults' };
export default meta;

const matches = Array.from({ length: 200 }, (_, index) => ({
  entry: {
    cwd: '/project',
    launchTarget: 'codex-acp' as const,
    sessionId: String(index),
    title: `Session ${String(index).padStart(3, '0')}`,
  },
  positions: new Set<number>([0, 1]),
}));

const renderRow: Parameters<typeof VirtualSearchResults>[0]['renderRow'] = entry => (
  <div className="border-b px-3 py-2 text-xs">{entry.title}</div>
);

export const ManyMatches = () => (
  <div className="flex h-80 w-72 flex-col border">
    <VirtualSearchResults highlightedKey={undefined} matches={matches} renderRow={renderRow} resetKey="a" />
  </div>
);

export const NoMatches = () => (
  <div className="flex h-40 w-72 flex-col border">
    <VirtualSearchResults highlightedKey={undefined} matches={[]} renderRow={renderRow} resetKey="a" />
  </div>
);
