/** The focusable option rows inside a `PickerListbox` (or an element containing one), in DOM order. */
export const listboxOptions = (list: HTMLElement) => Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
