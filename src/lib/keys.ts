// Your own keys for the reader and the player. The screens handle the usual keys; a key you chose stands for one of them.
export type KeyScope = 'reader' | 'player';
export const ACTIONS: Record<KeyScope, [key: string, what: string][]> = {
  reader: [
    ['n', 'Next chapter'],
    ['p', 'Previous chapter'],
    ['m', 'Show or hide the menu'],
    ['s', 'Auto-scroll'],
    ['b', 'Bookmark the page'],
    ['f', 'Full screen'],
    ['+', 'Zoom in'],
    ['-', 'Zoom out'],
    ['0', 'Reset the zoom'],
  ],
  player: [
    ['k', 'Play or pause'],
    ['l', 'Forward 10 seconds'],
    ['j', 'Back 10 seconds'],
    ['N', 'Next episode'],
    ['P', 'Previous episode'],
    ['f', 'Full screen'],
    ['t', 'Theater mode'],
    ['i', 'Picture-in-picture'],
    ['m', 'Mute'],
  ],
};
type Custom = Record<string, string>;
const idOf = (scope: KeyScope, usual: string) => `${scope}.${usual}`;
export const keyOf = (scope: KeyScope, usual: string, custom: Custom) => custom[idOf(scope, usual)] ?? usual;

/** The usual key that a pressed one stands for; '' when it was given up for another. */
export function usualKey(scope: KeyScope, pressed: string, custom: Custom) {
  const action = ACTIONS[scope].find(([usual]) => keyOf(scope, usual, custom) === pressed);
  if (action) return action[0];
  return ACTIONS[scope].some(([usual]) => usual === pressed) ? '' : pressed;
}

/** What stands in the way of using a key, or null. */
export function keyProblem(scope: KeyScope, usual: string, pressed: string, custom: Custom) {
  if ([...pressed].length !== 1 || pressed === ' ' || pressed === '?') return 'Choose a letter, a number or a sign';
  const taken = ACTIONS[scope].find(([u]) => u !== usual && keyOf(scope, u, custom) === pressed);
  return taken ? `That key is ${taken[1].toLowerCase()} already` : null;
}

export function withKey(custom: Custom, scope: KeyScope, usual: string, pressed: string) {
  const keys = { ...custom };
  if (pressed === usual) delete keys[idOf(scope, usual)];
  else keys[idOf(scope, usual)] = pressed;
  return keys;
}
