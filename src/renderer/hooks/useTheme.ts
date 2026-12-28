import { readingFamily } from '../util/readingFont';
import { themeTokens } from '../util/themeColors';
import { useEffect } from 'react';
import { useSettingsStore } from '../stores/settingsStore';

export const DEFAULT_TEXT_SIZE = 12;
export const TEXT_SIZES = Array.from({ length: 11 }, (_, index) => index + 8);

export function textSizePt(size?: number): number {
  return size !== undefined && TEXT_SIZES.includes(size) ? size : DEFAULT_TEXT_SIZE;
}

/**
 * Applies the current theme to the document root element.
 * Toggles the `dark` class on `<html>` based on the user's preference.
 * When set to 'system', listens for OS-level theme changes via matchMedia.
 */
export function useTheme(): void {
  const font = useSettingsStore(s => s.settings?.readingFont);
  useEffect(() => {
    document.documentElement.style.setProperty('--ne-reading-font', readingFamily(font));
  }, [font]);

  const size = useSettingsStore((s) => textSizePt(s.settings?.textSizePt));
  useEffect(() => {
    document.documentElement.style.setProperty('--ne-text-scale', String(size / DEFAULT_TEXT_SIZE));
  }, [size]);

  const theme = useSettingsStore((s) => s.settings?.theme ?? 'dark');
  const colors = useSettingsStore((s) => s.settings?.themeColors);

  useEffect(() => {
    const root = document.documentElement;

    const applyTheme = (isDark: boolean) => {
      root.classList.toggle('dark', isDark);
      root.style.colorScheme = isDark ? 'dark' : 'light';
      for (const [token, value] of Object.entries(themeTokens(isDark ? 'dark' : 'light', colors))) {
        if (value) root.style.setProperty(token, value);
        else root.style.removeProperty(token);
      }
    };

    if (theme === 'dark') {
      applyTheme(true);
      return;
    }

    if (theme === 'light') {
      applyTheme(false);
      return;
    }

    // theme === 'system' — follow OS preference
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    applyTheme(mq.matches);

    const handler = (e: MediaQueryListEvent) => applyTheme(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme, colors]);
}
