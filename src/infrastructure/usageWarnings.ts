import { spawn } from 'node:child_process';
import type { UsageWarning } from '@domain/types';
import type { ISettingsService } from '@domain/interfaces';
import { permissionsFor, type CliPermissions } from '@domain/cliPermissions';
import { cliLaunch } from './cliSandbox';

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function reset(value: unknown) {
  return typeof value === 'number' && value > 0 && Number.isFinite(value) ? value : undefined;
}

export function claudeWarning(event: Record<string, unknown>): UsageWarning | undefined {
  if (event.type !== 'rate_limit_event') return;
  const info = object(event.rate_limit_info);
  const fraction = info.utilization;
  const used = typeof fraction === 'number' && fraction >= 0 && fraction <= 1 ? Math.floor(fraction * 100 + 1e-9) : undefined;
  if (info.status !== 'allowed_warning' && info.status !== 'rejected' &&
      !(info.status === 'allowed' && used !== undefined && used >= 80)) return;
  const window = info.rateLimitType === 'five_hour' ? '5-hour' : info.rateLimitType === 'seven_day' ? 'weekly' : 'plan';
  return { provider: 'Claude', window, used, resetsAt: reset(info.resetsAt),
    status: info.status === 'rejected' || fraction === 1 ? 'reached' : 'near' };
}

// Account limits are distinct from the token counts returned by turn.completed.
export function codexWindows(result: unknown): UsageWarning[] {
  const data = object(result);
  const limits = object(object(data.rateLimitsByLimitId).codex ?? data.rateLimits);
  const windows: UsageWarning[] = [];
  for (const key of ['primary', 'secondary']) {
    const entry = object(limits[key]);
    const used = entry.usedPercent ?? entry.used_percent;
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 100) continue;
    const mins = entry.windowDurationMins ?? entry.window_minutes;
    const window = mins === 10080 ? 'weekly' : typeof mins === 'number' && mins > 0
      ? (mins % 60 === 0 ? `${mins / 60}-hour` : `${mins}-minute`) : key;
    windows.push({ provider: 'Codex', window, used: Math.floor(used), resetsAt: reset(entry.resetsAt ?? entry.resets_at),
      status: used === 100 ? 'reached' : used >= 80 ? 'near' : 'clear' });
  }
  return windows;
}

// A short-lived stdio client. No conversation, prompt, or generation request is sent.
export function readCodexLimits(books: string, policy: CliPermissions): Promise<UsageWarning[]> {
  return new Promise((resolve, reject) => {
    const launch = cliLaunch({ cli: 'codex', books, cwd: books, args: ['app-server', '--listen', 'stdio://'],
      policy: policy.mode === 'standard' ? policy : { ...policy, mode: 'strict' } });
    const child = spawn(launch.command, launch.args, { cwd: launch.cwd, env: launch.env, stdio: ['pipe', 'pipe', 'ignore'] });
    let finished = false;
    let initialized = false;
    let buffer = '';
    const timer = setTimeout(() => finish(), 12000);
    function finish(windows?: UsageWarning[]) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      if (windows?.length) resolve(windows);
      else reject(new Error('Codex account limits unavailable.'));
    }
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
    child.once('error', () => finish());
    child.once('close', () => finish());
    child.stdin.on('error', () => finish());
    child.stdout.on('data', (chunk: Buffer) => {
      if (finished) return;
      buffer += chunk.toString();
      if (buffer.length > 1024 * 1024) return finish();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        let reply;
        try { reply = object(JSON.parse(line)); } catch { continue; }
        if (reply.id === 1 && !initialized) {
          if (reply.error) return finish();
          initialized = true;
          send({ method: 'initialized' });
          send({ method: 'account/rateLimits/read', id: 2 });
        } else if (reply.id === 2 && initialized) {
          return finish(codexWindows(reply.result));
        }
      }
    });
    send({ method: 'initialize', id: 1, params: { clientInfo: { name: 'novel_engine', version: '1.0.0' } } });
  });
}

const interval = 60_000;

export class UsageWarnings {
  private nextCheck = 0;

  constructor(private settings: Pick<ISettingsService, 'load'>, private books: string,
    private notify: (warning: UsageWarning) => void) {}

  claude(event: Record<string, unknown>) {
    const warning = claudeWarning(event);
    if (warning) void this.settings.load().then(settings => {
      if (settings.showUsageWarnings) this.notify(warning);
    }).catch(() => {});
  }

  codexSnapshot(rateLimits: unknown) {
    const windows = codexWindows({ rateLimits });
    if (!windows.length) return;
    void this.settings.load().then(settings => {
      if (settings.showUsageWarnings) windows.forEach(warning => this.notify(warning));
    }).catch(() => {});
  }

  // Share checks across concurrent runs. Never delay a turn or affect its outcome.
  watchCodex() {
    const check = async () => {
      const settings = await this.settings.load();
      if (!settings.showUsageWarnings || Date.now() < this.nextCheck) return;
      this.nextCheck = Date.now() + interval;
      try {
        const windows = await readCodexLimits(this.books, permissionsFor(settings.cliPermissions?.codex));
        for (const warning of windows) this.notify(warning);
      } catch {
        this.notify({ provider: 'Codex', window: 'plan', status: 'unavailable' });
      }
    };
    const poll = () => { void check().catch(() => {}); };
    poll();
    const timer = setInterval(poll, interval);
    return () => clearInterval(timer);
  }
}
