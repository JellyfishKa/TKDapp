// 0.8.9 «Оформление»: a personal theme, colour set and text size, chosen on each device (never synced).
// Pure data and rules; the React side is UiTheme.tsx, the storage is local.ts.
import { contrast, lighten } from '../theme';
import { fallbackAccent, fallbackSecondary, type, validColor } from './tokens';

export type Scheme = 'light' | 'dark';
/** «Как в системе» / «Светлая» / «Тёмная». */
export type ThemeChoice = 'system' | Scheme;
export type PresetId = 'blue' | 'teal' | 'green' | 'violet' | 'red' | 'orange' | 'graphite';
/** «Как у федерации» or a ready set. */
export type ColorChoice = 'federation' | PresetId;
/** «Обычный» / «Крупный». */
export type TextSize = 'normal' | 'large';
export type Appearance = { theme: ThemeChoice; color: ColorChoice; textSize: TextSize };
export const DEFAULT_APPEARANCE: Appearance = { theme: 'system', color: 'federation', textSize: 'normal' };

export type Palette = {
  ink: string; muted: string; faint: string; page: string; card: string; line: string; lineStrong: string;
  danger: string; dangerBg: string; warning: string; warningBg: string; success: string; successBg: string;
  partial: string; partialBg: string; info: string; infoBg: string;
};

/** Page colours. Light is the palette used before 0.8.9. Contrast rules: appearance.test.ts. */
export const palettes: Record<Scheme, Palette> = {
  light: {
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
  },
  dark: {
    ink: '#E7EDF2',
    muted: '#A7B4BF',
    faint: '#7D8B96',
    page: '#10171E',
    card: '#1A232C',
    line: '#2C3843',
    lineStrong: '#45535F',
    danger: '#FF9C8F',
    dangerBg: '#3B1E1B',
    warning: '#F0C674',
    warningBg: '#362A12',
    success: '#7DD497',
    successBg: '#15301F',
    partial: '#FFAD72',
    partialBg: '#3A2415',
    info: '#9FCBE4',
    infoBg: '#16293A',
  },
};

type Colours = { accent: string; secondary: string };
export type Preset = { id: PresetId; label: string } & Record<Scheme, Colours>;

/** Ready sets, «Цвет» on the «Оформление» screen. No colour codes are shown to the person. */
export const presets: readonly Preset[] = [
  { id: 'blue', label: 'Синий', light: { accent: '#1F5FBF', secondary: '#E8B44B' }, dark: { accent: '#7AB0FF', secondary: '#E8B44B' } },
  { id: 'teal', label: 'Бирюзовый', light: { accent: '#0A6580', secondary: '#E8B44B' }, dark: { accent: '#4FC6DC', secondary: '#E8B44B' } },
  { id: 'green', label: 'Зелёный', light: { accent: '#1D7240', secondary: '#F2D04B' }, dark: { accent: '#63CF86', secondary: '#F2D04B' } },
  { id: 'violet', label: 'Фиолетовый', light: { accent: '#6A3FA0', secondary: '#F0B84A' }, dark: { accent: '#BB9CF2', secondary: '#F0B84A' } },
  { id: 'red', label: 'Красный', light: { accent: '#B3261E', secondary: '#F2C14E' }, dark: { accent: '#FF8F85', secondary: '#F2C14E' } },
  { id: 'orange', label: 'Оранжевый', light: { accent: '#A94A08', secondary: '#2B5A8C' }, dark: { accent: '#FFA35C', secondary: '#8FB8E8' } },
  { id: 'graphite', label: 'Графитовый', light: { accent: '#3D4A56', secondary: '#E8B44B' }, dark: { accent: '#B3C0CB', secondary: '#E8B44B' } },
];

/** «Крупный»: every size of the type scale times this. */
export const LARGE_TEXT_SCALE = 1.15;

export type TypeScale = typeof type;
export type ResolvedTheme = Colours & { scheme: Scheme; colors: Palette; textScale: number; type: TypeScale };

/** The federation's colour in the dark theme: lightened in steps until it stands out on a dark card and page (≥ 3:1). */
function liftForDark(accent: string, colors: Palette): string {
  let lifted = accent;
  for (let step = 1; step <= 20 && Math.min(contrast(lifted, colors.card), contrast(lifted, colors.page)) < 3; step++) lifted = lighten(accent, step * 0.05);
  return lifted;
}

function federationColours(scheme: Scheme, federation: FederationColours | null): Colours {
  const accent = validColor(federation?.primaryColor, fallbackAccent);
  return { accent: scheme === 'dark' ? liftForDark(accent, palettes.dark) : accent, secondary: validColor(federation?.secondaryColor, fallbackSecondary) };
}

function scaled(textScale: number): TypeScale {
  return Object.fromEntries(Object.entries(type).map(([key, size]) => [key, Math.round(size * textScale)])) as TypeScale;
}

export type FederationColours = { primaryColor?: string | null; secondaryColor?: string | null };

/** The one place that turns the person's choice, the system scheme and the federation colours into what screens draw with. */
export function resolveTheme(appearance: Appearance, system: Scheme | null | undefined, federation: FederationColours | null): ResolvedTheme {
  const scheme: Scheme = appearance.theme === 'system' ? (system === 'dark' ? 'dark' : 'light') : appearance.theme;
  const preset = presets.find(item => item.id === appearance.color);
  const textScale = appearance.textSize === 'large' ? LARGE_TEXT_SCALE : 1;
  return { scheme, colors: palettes[scheme], ...(preset ? preset[scheme] : federationColours(scheme, federation)), textScale, type: textScale === 1 ? type : scaled(textScale) };
}

/**
 * What the platform's own UI (Android dialogs of confirmAction, pull-to-refresh, menus) is told to draw in:
 * the chosen theme, or the system's when the person keeps «Как в системе».
 */
export function nativeColorScheme(theme: ThemeChoice): Scheme | 'unspecified' {
  return theme === 'system' ? 'unspecified' : theme;
}

const SCALED_KEYS = ['fontSize', 'lineHeight'];
/** «Крупный» in a style sheet: font sizes and line heights times `factor` (the same sheet when the factor is 1). */
export function scaleText<T extends Record<string, object>>(styles: T, factor: number): T {
  if (factor === 1) return styles;
  const scaleStyle = (style: object) => Object.fromEntries(Object.entries(style).map(([key, value]) =>
    [key, SCALED_KEYS.includes(key) && typeof value === 'number' ? Math.round(value * factor) : value]));
  return Object.fromEntries(Object.entries(styles).map(([name, style]) => [name, scaleStyle(style)])) as T;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}

/** Reads the stored choice once, where it enters; anything unknown falls back to the default, field by field. */
export function parseAppearance(raw: string | null): Appearance {
  let value: Record<string, unknown> = {};
  try { const parsed = raw ? JSON.parse(raw) : null; if (parsed && typeof parsed === 'object') value = parsed; } catch { /* Defaults. */ }
  return {
    theme: oneOf(value.theme, ['system', 'light', 'dark'], DEFAULT_APPEARANCE.theme),
    color: oneOf<ColorChoice>(value.color, ['federation', ...presets.map(preset => preset.id)], DEFAULT_APPEARANCE.color),
    textSize: oneOf(value.textSize, ['normal', 'large'], DEFAULT_APPEARANCE.textSize),
  };
}
