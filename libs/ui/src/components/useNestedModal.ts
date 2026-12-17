import { useCallback, useRef, useState } from 'react';

/**
 * A parent dialog that hides (not closes) while a nested modal is up, so its state survives and Base UI's focus traps do
 * not fight. Wire it up as: `open={parentOpen && !nested.hidden}` and `initialFocus={nested.initialFocus}` on the parent's
 * `DialogContent`, `ref={nested.opener(id)}` on each control that opens a nested modal, `nested.show(id)` from it, and
 * `nested.hide` when the nested modal closes. When the parent returns, focus lands on the control that opened it.
 */
export const useNestedModal = <Id extends string = 'nested'>() => {
  const [active, setActive] = useState<Id | undefined>(undefined);
  const elements = useRef(new Map<Id, HTMLElement>());
  const lastOpener = useRef<Id | undefined>(undefined);

  const show = useCallback((id: Id) => {
    lastOpener.current = id;
    setActive(id);
  }, []);
  const hide = useCallback(() => {
    setActive(undefined);
  }, []);
  const opener = useCallback(
    (id: Id) => (element: HTMLElement | null) => {
      if (element === null) elements.current.delete(id);
      else elements.current.set(id, element);
    },
    [],
  );
  const initialFocus = useCallback(
    () => (lastOpener.current === undefined ? true : (elements.current.get(lastOpener.current) ?? true)),
    [],
  );

  return { active, hidden: active !== undefined, hide, initialFocus, opener, show };
};
