type Rgba = readonly [number, number, number, number];

const parse = (color: string): Rgba | undefined => {
  const c = color.trim();
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(c)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? hex.replaceAll(/./g, h => h + h) : hex;
    const n = (i: number) => Number.parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(c)?.[1];
  if (fn !== undefined) {
    const parts = fn
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number.parseFloat);
    const [r, g, b, a = 1] = parts;
    if (r !== undefined && g !== undefined && b !== undefined && parts.every(Number.isFinite)) {
      return [r, g, b, a];
    }
  }
  return undefined;
};

/** Sets the alpha of a hex or `rgb()` color; any other color string is returned unchanged. */
export const alpha = (color: string, value: number): string => {
  const rgba = parse(color);
  return rgba === undefined ? color : `rgba(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${value})`;
};

const shift = (color: string, to: (channel: number) => number): string => {
  const rgba = parse(color);
  if (rgba === undefined) {
    return color;
  }
  const [r, g, b, a] = rgba;
  const out = [r, g, b].map(channel => Math.trunc(to(channel))).join(', ');
  return a === 1 ? `rgb(${out})` : `rgba(${out}, ${a})`;
};

/** Mixes a hex or `rgb()` color toward black by `amount` (0-1); other strings are returned unchanged. */
export const darken = (color: string, amount: number): string => shift(color, c => c * (1 - amount));

/** Mixes a hex or `rgb()` color toward white by `amount` (0-1); other strings are returned unchanged. */
export const lighten = (color: string, amount: number): string => shift(color, c => c + (255 - c) * amount);
