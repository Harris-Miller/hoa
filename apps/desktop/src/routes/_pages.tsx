import { createFileRoute } from '@tanstack/react-router';

import { PagesLayout } from '../components/pagesLayout/PagesLayout.tsx';

export const Route = createFileRoute('/_pages')({
  component: PagesLayout,
});
