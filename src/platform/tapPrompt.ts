/**
 * Web: browsers (iPhone Safari most strictly) let a page start a download or open a mailto: link only right after a
 * tap. When that moment has passed (the file was being fetched), the app shows one button and does it in that tap.
 * Pure state: src/ui/TapPrompt.tsx draws it.
 */
export type TapPrompt = { title: string; detail?: string; action: string; run: () => void };
type Pending = { prompt: TapPrompt; resolve: (pressed: boolean) => void };

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

/** Shows the prompt; resolves true after `run` ran inside the tap on its button, false when closed. */
export function askForTap(prompt: TapPrompt): Promise<boolean> {
  return new Promise(resolve => {
    pending?.resolve(false);
    pending = { prompt, resolve };
    notify();
  });
}
export function currentTapPrompt(): TapPrompt | null { return pending?.prompt ?? null; }
/** Called synchronously from the button's press handler: `run` happens inside the user's tap. */
export function pressTapPrompt(): void {
  const current = pending;
  if (!current) return;
  pending = null;
  try { current.prompt.run(); } finally { notify(); current.resolve(true); }
}
export function dismissTapPrompt(): void {
  const current = pending;
  if (!current) return;
  pending = null;
  notify();
  current.resolve(false);
}
export function subscribeTapPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

type ActivationNavigator = { userActivation?: { isActive: boolean } } | undefined;
/** Whether the page may still act on the last tap. Browsers without navigator.userActivation are assumed to allow it. */
export function hasUserActivation(nav: ActivationNavigator = typeof navigator === 'undefined' ? undefined : navigator as ActivationNavigator): boolean {
  return nav?.userActivation ? nav.userActivation.isActive : true;
}
/** Runs `run` now while the tap still counts, otherwise asks for one more tap. Resolves false if the person closed it. */
export async function runInTap(run: () => void, prompt: Omit<TapPrompt, 'run'>, active: () => boolean = () => hasUserActivation()): Promise<boolean> {
  if (active()) { run(); return true; }
  return askForTap({ ...prompt, run });
}
