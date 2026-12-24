import type { AirActivityState } from '@lib/orchestration/harness/airMeta';
import { CircleAlert, MessageCircleQuestion } from 'lucide-react';
import type { FC } from 'react';

import { Spinner } from '#ui/spinner';

/** Row badge for an **Activity state**: spinner while running, an icon when the Session needs input or errored. */
export const SessionActivityBadge: FC<{ readonly state: AirActivityState }> = ({ state }) => {
  switch (state) {
    case 'running':
      return <Spinner aria-label="Running" className="size-3.5 shrink-0" />;
    case 'requires_action':
      return (
        <span className="inline-flex shrink-0 text-warning" title="Needs input">
          <MessageCircleQuestion aria-label="Needs input" className="size-3.5" role="img" />
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex shrink-0 text-destructive" title="Error">
          <CircleAlert aria-label="Error" className="size-3.5" role="img" />
        </span>
      );
  }
};
