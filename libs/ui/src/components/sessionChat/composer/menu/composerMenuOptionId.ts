/** DOM id of option `index` in the menu `listboxId`; the editor's `aria-activedescendant` points at it. */
export const composerMenuOptionId = (listboxId: string, index: number): string =>
  `${listboxId}-option-${String(index)}`;
