import { PlanFileBannerView } from './PlanFileBannerView.tsx';

const meta = { title: 'Prompt Composer/PlanFileBannerView' };
export default meta;

const path = '/Users/someone/.claude/plans/a-rather-long-plan-file-name-that-needs-truncating-at-the-start.md';

export const PlainText = () => (
  <div className="w-80">
    <PlanFileBannerView path={path} />
  </div>
);

export const Link = () => (
  <div className="w-80">
    <PlanFileBannerView
      linkProps={{ onClick: () => undefined, onKeyDown: () => undefined, role: 'link', tabIndex: 0 }}
      path={path}
    />
  </div>
);
