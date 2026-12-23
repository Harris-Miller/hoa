import type { SyntheticEvent } from 'react';

const INTERACTIVE =
  'a, button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="tab"], [role="option"], [tabindex]:not([tabindex="-1"])';

/** A plain disclosure: a button that only toggles `aria-expanded`, not a menu / popup trigger or a link. */
const isDisclosureToggle = (control: Element): boolean =>
  control.hasAttribute('aria-expanded') &&
  !control.hasAttribute('aria-haspopup') &&
  !control.hasAttribute('href') &&
  control.matches('button, [role="button"], summary');

/**
 * Capture-phase guard. Allows a click only when the whole path from the target up to the wrapper contains exactly one
 * interactive element and it is a plain disclosure toggle. An action control nested inside a toggle (or around it) puts a
 * second interactive element on the path, so it is blocked even though an ancestor is a toggle.
 */
export const blockHostActions = (event: SyntheticEvent): void => {
  const { currentTarget, target } = event;
  // Keyboard activation (Enter / Space) is judged like a click; every other key (Tab, arrows, typing) is left alone.
  if (event.type === 'keydown' && !('key' in event && (event.key === 'Enter' || event.key === ' '))) {
    return;
  }
  if (!(target instanceof Element) || !(currentTarget instanceof Element)) {
    return;
  }
  const toolbar = target.closest('[role="toolbar"]');
  if (toolbar !== null && currentTarget.contains(toolbar)) {
    return;
  }
  let interactive = 0;
  let allDisclosure = true;
  for (let node: Element | null = target; node !== null && node !== currentTarget; node = node.parentElement) {
    if (node.matches(INTERACTIVE)) {
      interactive += 1;
      allDisclosure &&= isDisclosureToggle(node);
    }
  }
  if (interactive === 0 || (interactive === 1 && allDisclosure)) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
};
