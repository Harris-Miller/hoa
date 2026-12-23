import { bigintText, classifyValue, dateIso, functionName } from '../../atoms/atomValue.ts';
import type { ClassifiedValue } from '../../atoms/atomValue.ts';

/** One-line text for kinds shown inline; undefined for containers. */
export const inlineText = (classified: ClassifiedValue): string | undefined => {
  switch (classified.kind) {
    case 'string':
      return `"${classified.value}"`;
    case 'date':
      return dateIso(classified.value);
    case 'function':
      return `ƒ ${functionName(classified.value)}`;
    case 'bigint':
      return bigintText(classified.value);
    case 'boolean':
    case 'null':
    case 'number':
    case 'symbol':
    case 'undefined':
      return String(classified.value);
    default:
      return undefined;
  }
};

/** Short one-line text for a collapsed row, or undefined when the kind has no useful one-liner. */
export const atomValuePreview = (value: unknown): string | undefined => {
  const text = inlineText(classifyValue(value));
  return text !== undefined && text.length > 60 ? `${text.slice(0, 60)}…` : text;
};
