import { Platform, ViewStyle } from 'react-native';

/** Web on a PC: the app is a centred column, not stretched over a wide monitor (null on native: nothing changes). */
export const WEB_MAX_WIDTH = 1320;
export const WEB_DESKTOP_BREAKPOINT = 960;
export const webColumn: ViewStyle | null = Platform.OS === 'web' ? { width: '100%', maxWidth: WEB_MAX_WIDTH, alignSelf: 'center' } : null;
/** Forms (full-screen dialogs) on a PC: a readable width instead of fields 1200 px long. */
export const webForm: ViewStyle | null = Platform.OS === 'web' ? { width: '100%', maxWidth: 720, alignSelf: 'center' } : null;
