import { createFileRoute } from '@tanstack/react-router';

import { SessionsPage } from '../../components/SessionsPage.tsx';

export const Route = createFileRoute('/_pages/')({
  component: SessionsPage,
});
