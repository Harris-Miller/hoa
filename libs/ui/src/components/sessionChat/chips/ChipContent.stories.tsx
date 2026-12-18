import { ChipContent } from './ChipContent.tsx';

const meta = { title: 'Session Chat/ChipContent' };
export default meta;

export const Kinds = () => (
  <p className="text-sm">
    Run <ChipContent kind="command" label="/review" /> on{' '}
    <ChipContent href="src/app.ts" kind="markdownLink" label="@app.ts" /> and{' '}
    <ChipContent href="docs/" kind="markdownLink" label="@docs" />.
  </p>
);

export const Wrapping = () => (
  <div className="w-48 text-sm">
    <ChipContent
      className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
      kind="command"
      label="/a-very-long-command-name-that-wraps"
    />
  </div>
);
