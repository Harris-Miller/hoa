import { SessionSearchField } from './SessionSearchField.tsx';

const meta = { title: 'Session History/SessionSearchField' };
export default meta;

const noop = () => undefined;

export const States = () => (
  <div className="flex w-72 flex-col gap-3">
    <SessionSearchField ariaLabel="Search sessions" onChange={noop} onClear={noop} value="" />
    <SessionSearchField ariaLabel="Search sessions" onChange={noop} onClear={noop} value="handoff" />
    <SessionSearchField ariaLabel="Search sessions" disabled onChange={noop} onClear={noop} value="" />
  </div>
);
