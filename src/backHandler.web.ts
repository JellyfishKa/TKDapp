import { createHistoryBack } from './platform/historyBack';

/**
 * Web: the browser's «Назад» (and the swipe back of an iPhone home-screen app) acts like Android's back button —
 * it closes the open screen inside the app instead of leaving the app. Same API as React Native's BackHandler.
 */
export const BackHandler = createHistoryBack(typeof window !== 'undefined' ? window : null);
