import { createFileRoute, redirect } from '@tanstack/react-router';

import { SettingsPage } from '../../components/SettingsPage.tsx';

export const Route = createFileRoute('/settings')({
  beforeLoad: ({ location }) => {
    if (location.pathname === '/settings' || location.pathname === '/settings/') {
      // TanStack Router control-flow: redirect is thrown, not an Error.
      // oxlint-disable-next-line typescript/only-throw-error -- redirect()
      throw redirect({ params: { category: 'general' }, to: '/settings/$category' });
    }
  },
  component: SettingsPage,
});
