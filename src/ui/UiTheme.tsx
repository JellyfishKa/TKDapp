import React, { createContext, useContext } from 'react';
import { fallbackAccent, fallbackSecondary } from './tokens';

export type UiTheme = { accent: string; secondary: string };
const UiThemeContext = createContext<UiTheme>({ accent: fallbackAccent, secondary: fallbackSecondary });

export function UiThemeProvider({ accent, secondary, children }: UiTheme & { children: React.ReactNode }) {
  return <UiThemeContext.Provider value={{ accent, secondary }}>{children}</UiThemeContext.Provider>;
}

export function useUiTheme(): UiTheme { return useContext(UiThemeContext); }
