import { describe, expect, it } from 'vitest';
import { contrast, foregroundOn, readableAccent } from '../theme';
import { DEFAULT_APPEARANCE, LARGE_TEXT_SCALE, nativeColorScheme, palettes, parseAppearance, presets, resolveTheme, scaleText, Scheme } from './appearance';
import { fallbackAccent, fallbackSecondary, type } from './tokens';

const schemes: Scheme[] = ['light', 'dark'];
const federation = { primaryColor: '#123456', secondaryColor: '#E8B44B' };

describe('ready colour sets (WCAG AA)', () => {
  it('offers 6–8 named sets, each with a light and a dark variant', () => {
    expect(presets.length).toBeGreaterThanOrEqual(6);
    expect(presets.length).toBeLessThanOrEqual(8);
    expect(new Set(presets.map(preset => preset.label)).size).toBe(presets.length);
    for (const preset of presets) for (const scheme of schemes) expect(preset[scheme].accent).toMatch(/^#[0-9A-F]{6}$/);
  });

  for (const preset of presets) for (const scheme of schemes) {
    it(`«${preset.label}», ${scheme}: text on the accent ≥ 4.5, the accent on the page and on a card ≥ 3`, () => {
      const { accent } = preset[scheme];
      const page = palettes[scheme];
      expect(contrast(foregroundOn(accent), accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent, page.page)).toBeGreaterThanOrEqual(3);
      expect(contrast(accent, page.card)).toBeGreaterThanOrEqual(3);
    });
  }
});

describe('page palettes (WCAG AA)', () => {
  for (const scheme of schemes) {
    const c = palettes[scheme];
    it(`${scheme}: body and secondary text on the page and on a card ≥ 4.5`, () => {
      for (const text of [c.ink, c.muted]) for (const background of [c.page, c.card]) expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
    });
    it(`${scheme}: status colours (оплачено / частично / долг / не оплачено), danger and success on their backgrounds and on a card ≥ 4.5`, () => {
      const pairs: Array<[string, string]> = [[c.success, c.successBg], [c.partial, c.partialBg], [c.warning, c.warningBg], [c.danger, c.dangerBg], [c.info, c.infoBg], [c.muted, c.page]];
      for (const [text, background] of pairs) {
        expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, c.card)).toBeGreaterThanOrEqual(4.5);
      }
    });
    it(`${scheme}: white or ink lettering on the danger colour ≥ 4.5 (badges)`, () => {
      expect(contrast(foregroundOn(c.danger), c.danger)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('the light palette is the one used before 0.8.9', () => {
    expect(palettes.light).toMatchObject({ ink: '#15293B', page: '#F3F5F7', card: '#FFFFFF', danger: '#A3362B', success: '#1D6A3A' });
  });
});

describe('resolveTheme', () => {
  it('defaults: the system scheme, the federation colours, normal text', () => {
    const theme = resolveTheme(DEFAULT_APPEARANCE, 'light', federation);
    expect(theme).toMatchObject({ scheme: 'light', accent: '#123456', secondary: '#E8B44B', textScale: 1 });
    expect(theme.colors).toBe(palettes.light);
    expect(theme.type).toEqual(type);
    expect(resolveTheme(DEFAULT_APPEARANCE, 'dark', federation).scheme).toBe('dark');
  });

  it('«Как в системе» without a known system scheme is light', () => {
    expect(resolveTheme(DEFAULT_APPEARANCE, null, federation).scheme).toBe('light');
  });

  it('«Светлая» / «Тёмная» win over the system scheme', () => {
    expect(resolveTheme({ ...DEFAULT_APPEARANCE, theme: 'light' }, 'dark', federation).colors).toBe(palettes.light);
    expect(resolveTheme({ ...DEFAULT_APPEARANCE, theme: 'dark' }, 'light', federation).colors).toBe(palettes.dark);
  });

  it('a ready set uses its own variant for the scheme, not the federation colours', () => {
    const teal = presets.find(preset => preset.id === 'teal')!;
    expect(resolveTheme({ ...DEFAULT_APPEARANCE, color: 'teal' }, 'light', federation)).toMatchObject(teal.light);
    expect(resolveTheme({ ...DEFAULT_APPEARANCE, color: 'teal', theme: 'dark' }, 'light', federation)).toMatchObject(teal.dark);
  });

  it('«Как у федерации» with an invalid colour or no federation falls back to the default colours, as before', () => {
    expect(resolveTheme(DEFAULT_APPEARANCE, 'light', { primaryColor: 'red', secondaryColor: null })).toMatchObject({ accent: fallbackAccent, secondary: fallbackSecondary });
    expect(resolveTheme(DEFAULT_APPEARANCE, 'light', null)).toMatchObject({ accent: fallbackAccent, secondary: fallbackSecondary });
  });

  it('«Как у федерации» with a too-light colour keeps it, with ink lettering and ink for accent text, as before', () => {
    const theme = resolveTheme(DEFAULT_APPEARANCE, 'light', { primaryColor: '#FFF799' });
    expect(theme.accent).toBe('#FFF799');
    expect(foregroundOn(theme.accent)).toBe(palettes.light.ink);
    expect(readableAccent(theme.accent, theme.colors)).toBe(palettes.light.ink);
  });

  it('«Как у федерации» in the dark theme lightens a dark federation colour until it stands out on a card (≥ 3)', () => {
    const theme = resolveTheme({ ...DEFAULT_APPEARANCE, theme: 'dark' }, 'light', federation);
    expect(theme.accent).not.toBe('#123456');
    expect(contrast(theme.accent, palettes.dark.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(theme.accent, palettes.dark.page)).toBeGreaterThanOrEqual(3);
    expect(contrast(foregroundOn(theme.accent), theme.accent)).toBeGreaterThanOrEqual(4.5);
    // A colour that already stands out stays as the federation set it.
    expect(resolveTheme({ ...DEFAULT_APPEARANCE, theme: 'dark' }, 'light', { primaryColor: '#FFF799' }).accent).toBe('#FFF799');
  });

  it('«Крупный» scales every size of the type scale; «Обычный» keeps it', () => {
    const large = resolveTheme({ ...DEFAULT_APPEARANCE, textSize: 'large' }, 'light', federation);
    expect(LARGE_TEXT_SCALE).toBeGreaterThanOrEqual(1.15);
    expect(LARGE_TEXT_SCALE).toBeLessThanOrEqual(1.2);
    expect(large.textScale).toBe(LARGE_TEXT_SCALE);
    for (const key of Object.keys(type) as Array<keyof typeof type>) expect(large.type[key]).toBe(Math.round(type[key] * LARGE_TEXT_SCALE));
  });

  it('accent text in the dark theme is readable on a dark card', () => {
    const theme = resolveTheme({ ...DEFAULT_APPEARANCE, theme: 'dark' }, 'light', { primaryColor: '#0A6580' });
    expect(contrast(readableAccent(theme.accent, theme.colors), theme.colors.card)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('scaleText («Крупный» for style sheets)', () => {
  const styles = { title: { color: '#000', fontSize: 20, lineHeight: 26, marginTop: 4 }, box: { padding: 8 } };

  it('scales font sizes and line heights, nothing else', () => {
    expect(scaleText(styles, 1.15)).toEqual({ title: { color: '#000', fontSize: 23, lineHeight: 30, marginTop: 4 }, box: { padding: 8 } });
  });

  it('«Обычный» returns the same sheet', () => {
    expect(scaleText(styles, 1)).toBe(styles);
  });
});

describe('parseAppearance (stored on the device)', () => {
  it('reads a saved choice', () => {
    expect(parseAppearance(JSON.stringify({ theme: 'dark', color: 'green', textSize: 'large' }))).toEqual({ theme: 'dark', color: 'green', textSize: 'large' });
  });

  it('nothing saved, broken or unknown values → the defaults, field by field', () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance('{oops')).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance('"dark"')).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance(JSON.stringify({ theme: 'night', color: 'pink', textSize: 'large' }))).toEqual({ ...DEFAULT_APPEARANCE, textSize: 'large' });
  });
});

describe('native dialogs follow the chosen theme', () => {
  it('«Тёмная» / «Светлая» are passed to the platform, «Как в системе» hands the choice back to the system', () => {
    expect(nativeColorScheme('dark')).toBe('dark');
    expect(nativeColorScheme('light')).toBe('light');
    expect(nativeColorScheme('system')).toBe('unspecified');
    expect(nativeColorScheme(DEFAULT_APPEARANCE.theme)).toBe('unspecified');
  });
});
