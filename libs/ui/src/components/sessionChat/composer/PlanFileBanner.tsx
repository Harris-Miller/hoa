import type { FC } from 'react';

import { useChatLinkProps } from '../useChatLinkProps.ts';
import { PlanFileBannerView } from './PlanFileBannerView.tsx';

/** Plan file of a Claude `ExitPlanMode` call; a link where the host can open files, plain text otherwise. */
export const PlanFileBanner: FC<{ readonly path: string }> = ({ path }) => {
  const linkProps = useChatLinkProps(path);
  return <PlanFileBannerView {...(linkProps === undefined ? {} : { linkProps })} path={path} />;
};
