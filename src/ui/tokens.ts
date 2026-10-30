// Design tokens shared by every screen. Colours are not here: they depend on the theme chosen on the device
// (src/ui/appearance.ts palettes, read through useUiTheme / makeStyles). Accent colours are only used for actions,
// active states and small marks, never for body text (see readableAccent/foregroundOn in ../theme).

export const fallbackAccent = '#0A6580';
export const fallbackSecondary = '#E8B44B';

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 20, xxl: 28 };
export const radius = { s: 8, m: 12, l: 16, pill: 999 };

// Type scale in sp. Base body text is 16.
export const type = {
  caption: 13,
  small: 14,
  body: 16,
  lead: 17,
  title: 20,
  heading: 26,
  display: 40,
};

// Minimum touch target in dp.
export const touch = 48;

/** `#RRGGBB` + alpha (0..1) → rgba() string; falls back to the input if it is not a hex color. */
export function tint(hex: string, alpha: number): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  const [r, g, b] = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function validColor(value: string | null | undefined, fallback: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(value || '') ? value as string : fallback;
}
