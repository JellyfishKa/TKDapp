import React, { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { onBrowserOnline } from '../launch';

/** While the app is open the clock screens (<Ticking>) are redrawn once a minute, so «Сегодня» and «Идёт сейчас» follow the clock. */
const CLOCK_TICK_MS = 60_000;

/**
 * 0.8.3: the minute tick (and the return to the app) redraws only the screens that read the clock («Сегодня», the
 * attendance screen) through <Ticking>, not the whole app: heavy screens («Оплаты») used to freeze once a minute.
 */
const clockListeners = new Set<() => void>();
function tickClock() { clockListeners.forEach(listener => listener()); }
export function Ticking({ render }: { render: () => React.ReactNode }) {
  const [, setMinute] = useState(0);
  useEffect(() => {
    const listener = () => setMinute(n => n + 1);
    clockListeners.add(listener);
    return () => { clockListeners.delete(listener); };
  }, []);
  return <>{render()}</>;
}

/**
 * 0.8.2: back in the app (often with the connection back too) `onReturn` sends what waits, and the clock screens are
 * redrawn for the current time; the minute tick runs only while the app is not in the background. `onLeave` runs when
 * the app goes to the background and on unmount. Web: the browser reporting the connection back also calls `onReturn`.
 */
export function useForeground(onReturn: () => void, onLeave: () => void) {
  const handlers = useRef({ onReturn, onLeave });
  handlers.current = { onReturn, onLeave };
  useEffect(() => {
    let minute: ReturnType<typeof setInterval> | null = null;
    const startClock = () => { if (minute === null) minute = setInterval(tickClock, CLOCK_TICK_MS); };
    const stopClock = () => { if (minute !== null) clearInterval(minute); minute = null; };
    let last = AppState.currentState;
    if (last !== 'background') startClock();
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active' && last !== 'active') { tickClock(); startClock(); handlers.current.onReturn(); }
      else if (next === 'background') { stopClock(); handlers.current.onLeave(); }
      last = next;
    });
    const offOnline = onBrowserOnline(() => handlers.current.onReturn());
    return () => { subscription.remove(); offOnline(); stopClock(); handlers.current.onLeave(); };
  }, []);
}
