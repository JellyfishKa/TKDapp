// Design tokens shared by every screen. Federation colors (accent/secondary) come
// from the server at runtime and are only used for actions, active states and
// small marks, never for body text (see readableAccent/foregroundOn in ../theme).
export const colors = {
  ink: '#15293B', // body text, 14:1 on white
  muted: '#4E5E6B', // secondary text, ≥ 6:1 on white and on `page`
  faint: '#7A8994', // placeholders only
  page: '#F3F5F7', // screen background
  card: '#FFFFFF',
  line: '#DCE3E8',
  lineStrong: '#B9C5CD',
  danger: '#A3362B',
  dangerBg: '#FCEDEB',
  warning: '#6E4A0E',
  warningBg: '#FFF3D6',
  success: '#1D6A3A',
  successBg: '#E6F4EA',
  partial: '#8A3D06', // 0.8.5: «оплачено частично» (orange), ≥ 6:1 on partialBg
  partialBg: '#FDEBDD',
  info: '#24485F',
  infoBg: '#E7F0F5',
};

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
