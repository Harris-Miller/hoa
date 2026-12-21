import { CircleAlert } from 'lucide-react';
import type { FC } from 'react';

import { Alert, AlertDescription, AlertTitle } from '#ui/alert';

import type { ChatItemOf } from './chatItemOf.ts';

export const RequestErrorView: FC<{ readonly item: ChatItemOf<'request_error'> }> = ({ item }) => (
  <li className="block px-4 py-2">
    <Alert variant="destructive">
      <CircleAlert />
      <AlertTitle>{`${item.method} failed (${String(item.code)})`}</AlertTitle>
      <AlertDescription>
        {item.message}
        {item.details === undefined ? null : <p className="mt-1 mb-0 text-muted-foreground">{item.details}</p>}
      </AlertDescription>
    </Alert>
  </li>
);
