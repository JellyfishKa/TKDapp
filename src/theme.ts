const ink = '#15293B';
const hexColor = /^#[0-9a-fA-F]{6}$/;

function luminance(hex: string): number {
  const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

/** WCAG contrast ratio of two `#RRGGBB` colours (1…21). */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function foregroundOn(background: string): string {
  if (!hexColor.test(background)) return ink;
  const whiteContrast = contrast('#FFFFFF', background);
  const inkContrast = contrast(ink, background);
  if (whiteContrast < 4.5 && inkContrast < 4.5) return '#000000';
  return whiteContrast >= inkContrast ? '#FFFFFF' : ink;
}

/**
 * The accent as a text colour on a card of the current palette (links, quiet buttons), or the palette's body text
 * when the accent is too faint there. Without a palette: on white with the light ink, as before 0.8.9.
 */
export function readableAccent(accent: string, on: { card: string; ink: string } = { card: '#FFFFFF', ink }): string {
  return hexColor.test(accent) && contrast(accent, on.card) >= 4.5 ? accent : on.ink;
}

/** Mixes `#RRGGBB` towards white (amount 0…1). */
export function lighten(hex: string, amount: number): string {
  const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  return '#' + channels.map(value => Math.round(value + (255 - value) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
}
