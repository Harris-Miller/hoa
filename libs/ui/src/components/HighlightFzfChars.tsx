/** Render a string with fzf match indices emphasized (and optional bold tail). */
import type { FC, ReactNode } from 'react';

import { fzfHighlightRuns } from './fzfHighlightRuns.ts';

export type HighlightFzfCharsProps = {
  /** Inclusive start index for bold styling (e.g. basename). */
  readonly boldFrom?: number;
  readonly positions: ReadonlySet<number>;
  readonly text: string;
};

export const HighlightFzfChars: FC<HighlightFzfCharsProps> = ({ boldFrom, positions, text }) => {
  if (positions.size === 0 && boldFrom === undefined) {
    return text.normalize();
  }
  const nodes: ReactNode[] = fzfHighlightRuns(text, positions, boldFrom).map(run =>
    run.highlighted || run.bold ? (
      <span
        className={run.highlighted ? 'rounded-xs bg-warning/30 font-bold' : 'font-bold'}
        key={`fzf-${String(run.start)}`}
      >
        {run.text}
      </span>
    ) : (
      run.text
    ),
  );
  return nodes;
};
