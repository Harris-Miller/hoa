import 'allotment/dist/style.css';
import { allotmentSashSx, useClientErrorSnackbar, usePersistedLayout } from '@lib/ui';
import Box from '@mui/material/Box';
import { Outlet, useLocation } from '@tanstack/react-router';
import { Allotment } from 'allotment';
import { useMemo } from 'react';
import type { FC } from 'react';

import { PagesShell } from '../PagesShell.tsx';
import { WORKBENCH_NAV_RAIL_WIDTH, WorkbenchNavRail } from '../workbenchNavRail/WorkbenchNavRail.tsx';
import { WorkstreamsRail } from '../workstreamsPage/WorkstreamsRail.tsx';
import {
  LEFT_PANE_MIN_SIZE,
  pageOfPathname,
  PAGES_LAYOUT_KEY,
  parsePagesLayout,
  shouldPersistSizes,
} from './pagesLayout.ts';
import { PagesLayoutContext } from './PagesLayoutContext.ts';

/** One resizable left panel shared by the Sessions Page and Workstreams Page: it never remounts when switching, so its width and open state carry over. */
export const PagesLayout: FC = () => {
  const { clientErrorSnackbar, onClientError } = useClientErrorSnackbar();
  const { commit, layout } = usePersistedLayout({ key: PAGES_LAYOUT_KEY, parse: parsePagesLayout });
  const pathname = useLocation({ select: location => location.pathname });
  const page = pageOfPathname(pathname);
  const { leftPanelOpen } = layout;

  const context = useMemo(
    () => ({
      closeLeftPanel: () => {
        commit({ leftPanelOpen: false });
      },
      leftPanelOpen,
      onClientError,
      openLeftPanel: () => {
        commit({ leftPanelOpen: true });
      },
    }),
    [commit, leftPanelOpen, onClientError],
  );

  return (
    <PagesLayoutContext value={context}>
      <PagesShell page={page}>
        <Box sx={theme => ({ ...allotmentSashSx(theme), height: '100%' })}>
          <Allotment
            defaultSizes={layout.horizontalSizes === undefined ? undefined : [...layout.horizontalSizes]}
            onChange={sizes => {
              if (shouldPersistSizes(sizes, leftPanelOpen)) commit({ horizontalSizes: sizes }, false);
            }}
            onVisibleChange={(index, visible) => {
              if (index === 0) commit({ leftPanelOpen: visible });
            }}
          >
            <Allotment.Pane
              minSize={LEFT_PANE_MIN_SIZE}
              preferredSize={WORKBENCH_NAV_RAIL_WIDTH}
              snap
              visible={leftPanelOpen}
            >
              <Box
                sx={{
                  bgcolor: 'background.paper',
                  boxSizing: 'border-box',
                  containerType: 'inline-size',
                  display: 'flex',
                  flexDirection: 'column',
                  height: '100%',
                  minHeight: 0,
                }}
              >
                {page === 'workstreams' ? (
                  <WorkstreamsRail onClientError={onClientError} onClose={context.closeLeftPanel} />
                ) : (
                  <WorkbenchNavRail onClientError={onClientError} onClose={context.closeLeftPanel} />
                )}
              </Box>
            </Allotment.Pane>
            <Allotment.Pane minSize={320}>
              <Outlet />
            </Allotment.Pane>
          </Allotment>
        </Box>
        {clientErrorSnackbar}
      </PagesShell>
    </PagesLayoutContext>
  );
};
