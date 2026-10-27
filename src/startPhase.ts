/**
 * Where the app starts when a session and a profile are saved: the PIN screen, «Придумайте PIN», or (web) signed out.
 * `pinRequired` (web): a session without a PIN is not resumed — whoever reloads the page must not get in without one.
 */
export function startPhase(hasPin: boolean, pinRequired: boolean): 'pin' | 'setupPin' | 'signedOut' {
  if (hasPin) return 'pin';
  return pinRequired ? 'signedOut' : 'setupPin';
}
