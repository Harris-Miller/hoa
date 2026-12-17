import { Option } from 'effect';

import { AtomValueView } from './AtomValueView.tsx';

const meta = { title: 'Developer/AtomValueView' };
export default meta;

export const Primitives = () => (
  <div className="flex flex-col gap-1">
    <AtomValueView value="text" />
    <AtomValueView value={42} />
    <AtomValueView value={null} />
    <AtomValueView value />
  </div>
);

export const Nested = () => <AtomValueView value={{ list: [1, 2, 3], map: new Map([['key', { nested: 7 }]]) }} />;

export const Options = () => (
  <div className="flex flex-col gap-1">
    <AtomValueView value={Option.some('value')} />
    <AtomValueView value={Option.none()} />
  </div>
);
