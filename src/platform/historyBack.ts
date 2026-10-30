type BackListener = () => boolean | null | undefined;
type HistoryWindow = {
  history: { state: unknown; pushState(state: unknown, title: string): void; back(): void };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

const GUARD = { tkdappBack: true };
/** After an unhandled Back the guard is put back on the next tap / key press, or when the page is shown again. */
const REARM_EVENTS = ['pointerdown', 'keydown', 'pageshow'];

/**
 * BackHandler for the browser: one extra history entry (a guard) is kept while the app has back listeners. The
 * browser's Back removes the guard (popstate); the newest listener that handles it (returns true) wins, and the
 * guard is put back so the next Back is caught too. When no listener handles it, the app is left (history.back());
 * if the browser stays on the page (nothing before it, e.g. a home-screen app), the guard comes back with the next
 * tap or key press, so the following Back is caught again.
 */
export function createHistoryBack(win: HistoryWindow | null) {
  const listeners: BackListener[] = [];
  let armed = false;
  let listening = false;
  let waitingToRearm = false;
  function arm() {
    if (armed || !win) return;
    armed = true;
    win.history.pushState(GUARD, '');
  }
  function rearm() {
    if (!win) return;
    waitingToRearm = false;
    REARM_EVENTS.forEach(type => win.removeEventListener(type, rearm));
    if (listeners.length) arm();
  }
  function install() {
    if (!win) return;
    if (!listening) {
      listening = true;
      win.addEventListener('popstate', () => {
        if (!armed) return;
        armed = false;
        for (let i = listeners.length - 1; i >= 0; i -= 1) {
          if (listeners[i]()) { arm(); return; }
        }
        // Nobody handled it: leave the app, and be ready again if the browser stays here.
        if (!waitingToRearm) { waitingToRearm = true; REARM_EVENTS.forEach(type => win.addEventListener(type, rearm)); }
        win.history.back();
      });
    }
    arm();
  }
  return {
    addEventListener(_event: 'hardwareBackPress', listener: BackListener) {
      listeners.push(listener);
      install();
      return { remove: () => { const index = listeners.lastIndexOf(listener); if (index >= 0) listeners.splice(index, 1); } };
    },
    exitApp() { win?.history.back(); },
  };
}
