import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Appearance as NativeAppearance, Platform, StyleSheet, useColorScheme } from 'react-native';
import { Appearance, DEFAULT_APPEARANCE, FederationColours, nativeColorScheme, ResolvedTheme, resolveTheme, scaleText } from './appearance';

/** What every screen draws with: the palette of the light or dark theme, the accent colours and the type scale. */
export type UiTheme = ResolvedTheme;
const UiThemeContext = createContext<UiTheme>(resolveTheme(DEFAULT_APPEARANCE, 'light', null));

/**
 * Root (`theme`): the whole resolved theme. Nested (`accent`, `secondary`): a panel that is handed an accent changes
 * only that; the palette, the scheme and the text size come from the parent.
 */
export function UiThemeProvider({ theme, accent, secondary, children }: { theme?: UiTheme; accent?: string; secondary?: string; children: React.ReactNode }) {
  const parent = useContext(UiThemeContext);
  const base = theme || parent;
  const value = useMemo(() => {
    const next = { accent: accent ?? base.accent, secondary: secondary ?? base.secondary };
    return next.accent === base.accent && next.secondary === base.secondary ? base : { ...base, ...next };
  }, [base, accent, secondary]);
  return <UiThemeContext.Provider value={value}>{children}</UiThemeContext.Provider>;
}

export function useUiTheme(): UiTheme { return useContext(UiThemeContext); }

/** The person's «Оформление» with the system scheme and the federation colours, kept as one object while they stay the same. */
export function useResolvedTheme(appearance: Appearance, federation: FederationColours | null): UiTheme {
  const choice = appearance.theme;
  // Native dialogs (Alert of confirmAction) follow the app's theme, not only the system's: «Тёмная» on a light phone
  // gave white dialogs over the dark app. «Как в системе» hands the choice back to the system ('unspecified').
  // Web has no such setting (react-native-web's Appearance has no setColorScheme).
  useEffect(() => {
    if (Platform.OS !== 'web' && typeof NativeAppearance.setColorScheme === 'function') NativeAppearance.setColorScheme(nativeColorScheme(choice));
  }, [choice]);
  const system = useColorScheme();
  const primary = federation?.primaryColor;
  const secondary = federation?.secondaryColor;
  return useMemo(() => resolveTheme(appearance, system === 'dark' ? 'dark' : 'light', { primaryColor: primary, secondaryColor: secondary }), [appearance, system, primary, secondary]);
}

/** Style factories see the palette and the accent; text sizes are scaled for «Крупный» by makeStyles itself. */
export type StyleTheme = Omit<UiTheme, 'type' | 'textScale'>;
type NamedStyles<T> = StyleSheet.NamedStyles<T>;

/**
 * Theme-aware style sheet: `const useStyles = makeStyles(({ colors }) => ({ … }))`, then `const s = useStyles()` in the
 * component. The sheet is built once per theme (light/dark, colour set, text size) and reused while the theme stays.
 * A component that provides the theme itself (App) passes it: `useStyles(theme)`.
 */
export function makeStyles<T extends NamedStyles<T> | NamedStyles<any>>(factory: (theme: StyleTheme) => T & NamedStyles<any>): (own?: UiTheme) => T {
  const sheets = new WeakMap<UiTheme, T>();
  return function useStyles(own?: UiTheme): T {
    const context = useUiTheme();
    const theme = own || context;
    let sheet = sheets.get(theme);
    if (!sheet) {
      sheet = StyleSheet.create(scaleText(factory(theme), theme.textScale));
      sheets.set(theme, sheet);
    }
    return sheet;
  };
}
