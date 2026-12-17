import { AppTitle } from './AppTitle.tsx';

const meta = { title: 'Layout/AppTitle' };
export default meta;

// AppTitle's label depends on the width of its nearest `@container` ancestor.
const At = ({ width }: { readonly width: number }) => (
  <div className="@container" style={{ width }}>
    <AppTitle />
  </div>
);

/** Below 260px: "HOA". */
export const Narrow = () => <At width={200} />;

/** 260px up to 390px: "The HOA". */
export const Medium = () => <At width={300} />;

/** 390px and up: "Harness Orchestrating Agents". */
export const Full = () => <At width={420} />;

/** Exactly at the 390px threshold: full name starts showing. */
export const FullAtThreshold = () => <At width={390} />;
