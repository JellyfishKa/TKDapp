import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useUiTheme } from './UiTheme';

/**
 * Status bar icons that stay visible on the page colour of the chosen theme. Web: the page around the app column
 * (wide screens) and the browser's scroll bars follow the theme too.
 */
export function ThemeStatusBar() {
  const { scheme, colors } = useUiTheme();
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    for (const element of [document.documentElement, document.body]) element.style.backgroundColor = colors.page;
    document.documentElement.style.colorScheme = scheme;
  }, [scheme, colors.page]);
  return <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />;
}
