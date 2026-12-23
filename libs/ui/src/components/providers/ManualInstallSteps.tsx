import type { FC } from 'react';

import { CommandSnippet } from './providerPresentation.tsx';

/** Manual fallback: the absolute `.vsix` path with a Copy button and the "Install from VSIX…" steps. */
export const ManualInstallSteps: FC<{ readonly path: string }> = ({ path }) => (
  <div className="mt-2.5 flex flex-col gap-2">
    <p className="text-sm text-muted-foreground">
      Install it by hand: in VS Code open Extensions → … → Install from VSIX… and pick:
    </p>
    <CommandSnippet command={path} />
  </div>
);
