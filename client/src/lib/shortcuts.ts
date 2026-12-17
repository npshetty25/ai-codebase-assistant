export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** The label of the main modifier key on this platform. */
export const MOD = isMac ? '⌘' : 'Ctrl';

/** True when a key press is meant for a text field, not for a shortcut. */
export function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

const PALETTE_EVENT = 'aica:command-palette';
const SHORTCUTS_EVENT = 'aica:shortcuts';

export const openCommandPalette = () => window.dispatchEvent(new Event(PALETTE_EVENT));
export const openShortcuts = () => window.dispatchEvent(new Event(SHORTCUTS_EVENT));

export function onOpenRequest(handlers: { palette: () => void; shortcuts: () => void }) {
  window.addEventListener(PALETTE_EVENT, handlers.palette);
  window.addEventListener(SHORTCUTS_EVENT, handlers.shortcuts);
  return () => {
    window.removeEventListener(PALETTE_EVENT, handlers.palette);
    window.removeEventListener(SHORTCUTS_EVENT, handlers.shortcuts);
  };
}

/** Every shortcut, for the help sheet. */
export const SHORTCUTS: { keys: string[]; action: string; where?: string }[] = [
  { keys: [MOD, 'K'], action: 'Open the command palette' },
  { keys: ['?'], action: 'Show keyboard shortcuts' },
  { keys: ['Alt', '1…7'], action: 'Switch project tab', where: 'Project' },
  { keys: ['Esc'], action: 'Close the code panel or a dialog' },
  { keys: ['Enter'], action: 'Send the question', where: 'Ask AI' },
  { keys: ['Shift', 'Enter'], action: 'New line in the question', where: 'Ask AI' },
  { keys: ['↑', '↓'], action: 'Move through results', where: 'Palette' },
  { keys: ['Enter'], action: 'Run the selected command', where: 'Palette' },
];
