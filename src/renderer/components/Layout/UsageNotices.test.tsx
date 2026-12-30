import { expect, it } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { makeAppSettings } from '../../../test/novelEngineMock';
import { renderApp } from '../../../test/renderWithState';
import { resetStoresBeforeEach } from '../../../test/resetStores';
import { useSettingsStore } from '../../stores/settingsStore';
import { UsageNotices } from './UsageNotices';

resetStoresBeforeEach(useSettingsStore);

it('keeps dismissed warnings quiet until usage increases or a new window starts', () => {
  const settings = makeAppSettings({ showUsageWarnings: true });
  const { bridge } = renderApp(<UsageNotices />, { stores: [[useSettingsStore, { settings }]] });
  const resetsAt = Math.floor(Date.now() / 1000) + 500;
  const emit = (used: number, status = 'near') => act(() => bridge.emit('usage:warning', {
    provider: 'Codex', window: 'weekly', status, used, resetsAt,
  }));
  emit(81);
  expect(screen.getByRole('alert')).toHaveTextContent('81% of your Codex weekly limit used. Resets');
  fireEvent.click(screen.getByText('Dismiss'));
  emit(85);
  expect(screen.queryByRole('alert')).toBeNull();
  emit(90);
  expect(screen.getByRole('alert')).toHaveTextContent('90%');
  emit(1, 'clear');
  expect(screen.queryByRole('alert')).toBeNull();
  emit(95);
  act(() => useSettingsStore.setState({ settings: { ...settings, showUsageWarnings: false } }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(bridge.listenerCount('usage:warning')).toBe(0);
});
