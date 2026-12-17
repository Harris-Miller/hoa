import { PageTitle } from './PageTitle.tsx';

const meta = { title: 'Layout/PageTitle' };
export default meta;

export const Default = () => <PageTitle>Workstreams</PageTitle>;

export const LongTitle = () => (
  <div className="w-48">
    <PageTitle>A very long page title that exceeds the panel width</PageTitle>
  </div>
);
