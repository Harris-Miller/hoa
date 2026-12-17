import { HighlightFzfChars } from './HighlightFzfChars.tsx';

const meta = { title: 'Text/HighlightFzfChars' };
export default meta;

export const Plain = () => <HighlightFzfChars positions={new Set()} text="src/components/App.tsx" />;

export const MatchedCharacters = () => (
  <HighlightFzfChars positions={new Set([4, 5, 14])} text="src/components/App.tsx" />
);

export const BoldBasename = () => (
  <HighlightFzfChars boldFrom={15} positions={new Set([15, 16])} text="src/components/App.tsx" />
);
