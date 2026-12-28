import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { AppSettings } from '@domain/types';
import { useTheme } from '../../hooks/useTheme';
import { useSettingsStore } from '../../stores/settingsStore';
import { makeAppSettings } from '../../../test/novelEngineMock';
import { renderApp } from '../../../test/renderWithState';
import { resetStoresBeforeEach } from '../../../test/resetStores';
import { AppearanceSection } from './AppearanceSection';

resetStoresBeforeEach(useSettingsStore);
afterEach(() => {
  document.documentElement.removeAttribute('style');
  document.documentElement.classList.remove('dark');
  vi.unstubAllGlobals();
});

it('edits a color via HSV or hex without changing the current theme, and resets just that palette', async () => {
  let settings = makeAppSettings({ theme: 'system', themeColors: {
    dark: { primary: '#102030' }, light: { secondary: '#ff0000' },
  } });
  const update = vi.fn(async (patch: Partial<AppSettings>) => { settings = { ...settings, ...patch }; });
  renderApp(<AppearanceSection />, {
    stores: [[useSettingsStore, { settings }]],
    bridge: { settings: { update, load: vi.fn(async () => settings) } },
  });
  const swatch = screen.getByRole('button', { name: 'Light Secondary color' });
  fireEvent.click(swatch);
  fireEvent.change(screen.getByLabelText('Hue'), { target: { value: '120' } });
  expect(screen.getByLabelText('Hex')).toHaveValue('#00ff00');
  fireEvent.change(screen.getByLabelText('Saturation'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('Value'), { target: { value: '50' } });
  expect(screen.getByLabelText('Hex')).toHaveValue('#808080');
  fireEvent.click(screen.getByText('Cancel'));
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(swatch);
  fireEvent.change(screen.getByLabelText('Hex'), { target: { value: '#1266aa' } });
  fireEvent.click(screen.getByText('Apply color'));
  await waitFor(() => expect(swatch).toHaveAttribute('title', 'Light accent · #1266aa'));
  expect(settings.theme).toBe('system');
  expect(settings.themeColors?.dark?.primary).toBe('#102030');
  fireEvent.click(screen.getByRole('button', { name: 'Reset Light colors' }));
  await waitFor(() => expect(swatch).toHaveAttribute('title', 'Light accent · #a97f35'));
  expect(settings.themeColors).toEqual({ dark: { primary: '#102030' } });
});

it('applies both palettes on system changes and removes overrides in fixed modes', () => {
  const add = vi.fn();
  const remove = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: add, removeEventListener: remove }));
  useSettingsStore.setState({ settings: makeAppSettings({ theme: 'system', themeColors: {
    dark: { primary: '#212345', secondary: '#aaffbb' }, light: { primary: '#ddeeff' },
  } }) });
  renderHook(useTheme);
  const root = document.documentElement;
  expect(root.style.getPropertyValue('--ne-bg0')).toBe('#212345');
  expect(root.style.getPropertyValue('--ne-brass')).toBe('#aaffbb');
  act(() => add.mock.calls[0][1]({ matches: false }));
  expect(root.classList.contains('dark')).toBe(false);
  expect(root.style.getPropertyValue('--ne-bg0')).toBe('#ddeeff');
  expect(root.style.getPropertyValue('--ne-brass')).toBe('');
  act(() => useSettingsStore.setState({ settings: makeAppSettings({ theme: 'dark' }) }));
  expect(remove).toHaveBeenCalledWith('change', add.mock.calls[0][1]);
  expect(root.classList.contains('dark')).toBe(true);
  expect(root.style.getPropertyValue('--ne-bg0')).toBe('');
  expect(root.style.getPropertyValue('--ne-ink')).toBe('');
});

it('saves the base text size immediately and keeps it across theme changes', async () => {
  let settings = makeAppSettings({ theme: 'dark' });
  const update = vi.fn(async (patch: Partial<AppSettings>) => { settings = { ...settings, ...patch }; });
  renderApp(<AppearanceSection />, {
    stores: [[useSettingsStore, { settings }]],
    bridge: { settings: { update, load: vi.fn(async () => settings) } },
  });
  renderHook(useTheme);
  const size = screen.getByRole('combobox', { name: 'Text size' });
  const scale = () => document.documentElement.style.getPropertyValue('--ne-text-scale');
  expect(size).toHaveValue('12');
  expect(scale()).toBe('1');
  expect(within(size).getAllByRole('option')).toHaveLength(11);
  fireEvent.change(size, { target: { value: '18' } });
  await waitFor(() => expect(scale()).toBe('1.5'));
  expect(update).toHaveBeenCalledWith({ textSizePt: 18 });
  fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
  await waitFor(() => expect(document.documentElement.style.colorScheme).toBe('light'));
  expect(scale()).toBe('1.5');
  fireEvent.change(size, { target: { value: '8' } });
  await waitFor(() => expect(Number(scale())).toBeCloseTo(8 / 12));
  fireEvent.change(size, { target: { value: '12' } });
  await waitFor(() => expect(scale()).toBe('1'));
});

it('previews and saves reading fonts, including installed families requested by the user', async () => {
  let settings = makeAppSettings({ theme: 'light', textSizePt: 14 });
  const update = vi.fn(async (patch: Partial<AppSettings>) => { settings = { ...settings, ...patch }; });
  const list = vi.fn(async () => [{ family: 'Noto Serif' }, { family: 'Noto Serif' }]);
  vi.stubGlobal('queryLocalFonts', list);
  const view = renderApp(<AppearanceSection />, {
    stores: [[useSettingsStore, { settings }]],
    bridge: { settings: { update, load: vi.fn(async () => settings) } },
  });
  renderHook(useTheme);
  const picker = screen.getByRole('combobox', { name: 'Reading font' });
  const font = () => document.documentElement.style.getPropertyValue('--ne-reading-font');
  expect(picker).toHaveValue('fraunces');
  expect(list).not.toHaveBeenCalled();
  fireEvent.change(picker, { target: { value: 'inter' } });
  await waitFor(() => expect(font()).toBe('var(--ne-ui)'));
  expect(screen.getByText(/The rain had stopped/).style.fontFamily).toBe('var(--ne-ui)');
  fireEvent.click(screen.getByRole('button', { name: 'Show installed fonts' }));
  await screen.findByRole('option', { name: 'Noto Serif' });
  fireEvent.change(picker, { target: { value: 'local:Noto Serif' } });
  await waitFor(() => expect(font()).toBe('"Noto Serif", var(--ne-serif)'));
  expect(update).toHaveBeenLastCalledWith({ readingFont: 'local:Noto Serif' });
  expect(settings.textSizePt).toBe(14);
  view.unmount();
  renderApp(<AppearanceSection />, { stores: [[useSettingsStore, { settings }]] });
  expect(screen.getByRole('combobox', { name: 'Reading font' })).toHaveValue('local:Noto Serif');
  expect(list).toHaveBeenCalledTimes(1);
});

it('saves the command palette shortcut', async () => {
  let settings = makeAppSettings();
  const update = vi.fn(async (patch: Partial<AppSettings>) => { settings = { ...settings, ...patch }; });
  renderApp(<AppearanceSection />, {
    stores: [[useSettingsStore, { settings }]],
    bridge: { settings: { update, load: vi.fn(async () => settings) } },
  });
  const select = screen.getByLabelText('Command palette shortcut');
  expect(select).toHaveValue('k');
  fireEvent.change(select, { target: { value: 'f8' } });
  await waitFor(() => expect(select).toHaveValue('f8'));
  expect(update).toHaveBeenCalledWith({ paletteShortcut: 'f8' });
});
