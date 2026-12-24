import { AgentMessageView } from './AgentMessageView.tsx';

const meta = { title: 'Components/AgentMessageView' };
export default meta;

export const States = () => (
  <ul className="flex max-w-xl flex-col p-0">
    <AgentMessageView
      id="a1"
      text={'Done. Changes:\n\n- Migrated **transcript** rows\n- Added `stories`\n\n```ts\nconst x = 1;\n```'}
    />
    <AgentMessageView id="a2" text="" />
  </ul>
);
