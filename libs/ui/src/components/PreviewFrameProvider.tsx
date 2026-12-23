'use client';

import type { ReactNode } from 'react';

import { PreviewFrameContext, PreviewPortalNodeContext } from './preview-frame.tsx';

export const PreviewFrameProvider = (props: { children: ReactNode; container?: HTMLElement | null }) => (
  <PreviewFrameContext.Provider value>
    <PreviewPortalNodeContext.Provider value={props.container ?? null}>
      {props.children}
    </PreviewPortalNodeContext.Provider>
  </PreviewFrameContext.Provider>
);
