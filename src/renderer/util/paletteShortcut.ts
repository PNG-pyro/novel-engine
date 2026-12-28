import type { AppSettings } from '@domain/types';

const mac = navigator.userAgent.includes('Macintosh');
const modifier = mac ? 'Command' : 'Ctrl';
export const paletteShortcuts = {
  k: modifier + '+K',
  shiftK: modifier + '+Shift+K',
  shiftP: modifier + '+Shift+P',
  f8: 'F8',
  off: 'Disabled',
};

export function paletteShortcut(value: AppSettings['paletteShortcut']) {
  return value && Object.hasOwn(paletteShortcuts, value) ? value : 'k';
}

export function matchesPaletteShortcut(event: KeyboardEvent, value: AppSettings['paletteShortcut']) {
  const shortcut = paletteShortcut(value);
  if (event.isComposing || event.altKey || shortcut === 'off') return false;
  if (shortcut === 'f8') return event.key === 'F8' && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  const primaryOnly = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!primaryOnly) return false;
  return event.shiftKey === (shortcut !== 'k') && event.key.toLowerCase() === (shortcut === 'shiftP' ? 'p' : 'k');
}
