import { afterEach, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { DEFAULT_SETTINGS } from '@domain/constants';
import { defaultPermissions } from '@domain/cliPermissions';
import { makeFakeSpawn } from '../test/fakeProcess';
import { UsageWarnings, claudeWarning, codexWindows, readCodexLimits } from './usageWarnings';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('uses Claude plan events, including early warnings without a percentage', () => {
  const event = (info: object) => claudeWarning({ type: 'rate_limit_event', rate_limit_info: info });
  expect(event({ status: 'allowed_warning' })).toMatchObject({ status: 'near', provider: 'Claude' });
  expect(event({ status: 'allowed', utilization: 0.79 })).toBeUndefined();
  expect(event({ status: 'allowed', utilization: 0.9, rateLimitType: 'five_hour', resetsAt: 123 }))
    .toMatchObject({ window: '5-hour', used: 90, resetsAt: 123 });
  expect(event({ status: 'rejected' })).toMatchObject({ status: 'reached' });
  expect(claudeWarning({ type: 'assistant', message: { usage: { input_tokens: 50000 } } })).toBeUndefined();
});

it('reads both Codex windows and distinguishes a healthy window from missing data', () => {
  expect(codexWindows({ rateLimitsByLimitId: { codex: {
    primary: { usedPercent: 79, windowDurationMins: 300 },
    secondary: { usedPercent: 100, windowDurationMins: 10080 },
  } } })).toMatchObject([{ window: '5-hour', status: 'clear' }, { window: 'weekly', status: 'reached' }]);
  expect(codexWindows({ rateLimits: { primary: null, secondary: null } })).toEqual([]);
});

it('never starts a probe or sends warnings when disabled', async () => {
  const notify = vi.fn();
  const monitor = new UsageWarnings({ load: async () => DEFAULT_SETTINGS }, '/books', notify);
  const stop = monitor.watchCodex();
  monitor.claude({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning' } });
  await Promise.resolve();
  stop();
  expect(spawn).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
});

it('shares a single quota check across Codex turns and cleans up after a fragmented response', async () => {
  vi.useFakeTimers();
  const fake = makeFakeSpawn();
  vi.mocked(spawn).mockImplementation(fake.spawnMock as unknown as typeof spawn);
  const notify = vi.fn();
  const monitor = new UsageWarnings({ load: async () => ({ ...DEFAULT_SETTINGS, showUsageWarnings: true }) }, '/books', notify);
  const stop = monitor.watchCodex();
  const stopSecond = monitor.watchCodex();
  await vi.advanceTimersByTimeAsync(1);
  expect(fake.children).toHaveLength(1);
  const child = fake.children[0];
  expect(child.stdin.written).toContain('initialize');
  child.pushStdout('{"id":1,"result":{}}\n');
  expect(child.stdin.written).toContain('account/rateLimits/read');
  expect(child.stdin.written).not.toContain('turn/start');
  child.pushStdout('{"id":2,"result":{"rateLimits":{"primary":');
  child.pushStdout('{"usedPercent":80,"windowDurationMins":300}}}}\n');
  await vi.advanceTimersByTimeAsync(1);
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ provider: 'Codex', status: 'near', used: 80 }));
  expect(child.killed).toBe(true);
  stop();
  stopSecond();
  await vi.advanceTimersByTimeAsync(65000);
  expect(fake.children).toHaveLength(1);
});

it('stops an unresponsive app server without stalling the agent', async () => {
  vi.useFakeTimers();
  const fake = makeFakeSpawn();
  vi.mocked(spawn).mockImplementation(fake.spawnMock as unknown as typeof spawn);
  const result = expect(readCodexLimits('/books', defaultPermissions)).rejects.toThrow('unavailable');
  await vi.advanceTimersByTimeAsync(12000);
  await result;
  expect(fake.children[0].killed).toBe(true);
});

it('also handles quota snapshots carried in Codex token_count events', async () => {
  const notify = vi.fn();
  const monitor = new UsageWarnings({ load: async () => ({ ...DEFAULT_SETTINGS, showUsageWarnings: true }) }, '/books', notify);
  monitor.codexSnapshot({ primary: { used_percent: 97, window_minutes: 300, resets_at: 1234 } });
  await Promise.resolve();
  expect(notify).toHaveBeenCalledWith({ provider: 'Codex', window: '5-hour', used: 97, resetsAt: 1234, status: 'near' });
});
