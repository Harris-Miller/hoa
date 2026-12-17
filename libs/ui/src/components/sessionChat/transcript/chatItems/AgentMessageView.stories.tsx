import { AgentMessageView } from './AgentMessageView.tsx';

const meta = { title: 'Components/AgentMessageView' };
export default meta;

export const States = () => (
  <ul className="flex max-w-xl list-none flex-col p-0">
    <AgentMessageView
      text={'Done. Changes:\n\n- Migrated **transcript** rows\n- Added `stories`\n\n```ts\nconst x = 1;\n```'}
    />
    <AgentMessageView text="" />
  </ul>
);
