import { useAtomValue } from '@effect/atom-react';
import type { FC } from 'react';

import { selectedSubagentNameAtom } from '../../../../atoms/backendState.atoms.ts';
import type { ChatItemOf } from './chatItemOf.ts';

export const InterSessionMessageView: FC<{ readonly item: ChatItemOf<'inter_session_message'> }> = ({ item }) => {
  const recipientName = useAtomValue(selectedSubagentNameAtom(item.recipientSessionId));
  const senderName = useAtomValue(selectedSubagentNameAtom(item.senderSessionId));
  const nameOf = (id: string | undefined, name: string | undefined) =>
    id === undefined ? undefined : (name ?? 'another session');
  const to = nameOf(item.recipientSessionId, recipientName);
  const from = nameOf(item.senderSessionId, senderName);
  const caption = to === undefined ? `From ${from ?? 'another session'} · inter-session message` : `To ${to}`;
  return (
    <li className="py-0.5">
      <div className="border-s-[3px] border-solid border-border ps-2">
        <div className="text-xs text-muted-foreground">{caption}</div>
        <div className="text-sm whitespace-pre-wrap">{item.text}</div>
      </div>
    </li>
  );
};
