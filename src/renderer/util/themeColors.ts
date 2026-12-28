import type { AppSettings } from '@domain/types';

export type Mode = 'dark' | 'light';
export type Slot = 'primary' | 'secondary';
export const defaults = {
  dark: { primary: '#131110', secondary: '#c9a25c' },
  light: { primary: '#faf7f2', secondary: '#a97f35' },
};

export function palette(colors: AppSettings['themeColors'], mode: Mode) {
  const color = (slot: Slot) => {
    const saved = colors?.[mode]?.[slot];
    return saved && /^#[0-9a-f]{6}$/i.test(saved) ? saved : defaults[mode][slot];
  };
  return { primary: color('primary'), secondary: color('secondary') };
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string) {
  const x = luminance(a) + 0.05;
  const y = luminance(b) + 0.05;
  return Math.max(x, y) / Math.min(x, y);
}

// Return null for stock tokens so switching palettes restores the original CSS.
export function themeTokens(mode: Mode, colors: AppSettings['themeColors']) {
  const { primary, secondary } = palette(colors, mode);
  const customBackground = primary !== defaults[mode].primary;
  const customAccent = secondary !== defaults[mode].secondary;
  const ink = luminance(primary) < 0.179 ? '#ffffff' : '#000000';
  const mix = (base: string, percent: number) => `color-mix(in srgb, ${ink} ${percent}%, ${base})`;
  const surface = (percent: number) => customBackground ? mix(primary, percent) : null;
  return {
    '--ne-bg0': customBackground ? primary : null,
    '--ne-bg1': surface(4),
    '--ne-bg2': surface(8),
    '--ne-bg3': surface(12),
    '--ne-line': surface(20),
    '--ne-line-soft': surface(13),
    '--ne-ink': surface(96),
    '--ne-ink-dim': surface(76),
    '--ne-ink-faint': surface(61),
    '--ne-brass': customAccent ? secondary : null,
    '--ne-brass-hi': customAccent ? mix(secondary, 20) : null,
    '--ne-brass-dim': customAccent ? `color-mix(in srgb, ${secondary} 16%, transparent)` : null,
  };
}
