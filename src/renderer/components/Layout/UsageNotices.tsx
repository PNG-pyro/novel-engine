import { useEffect, useState } from 'react';
import type { UsageWarning } from '@domain/types';
import { useSettingsStore } from '../../stores/settingsStore';

function message(w: UsageWarning) {
  if (w.status === 'unavailable') return 'Codex couldn’t report your account limits. Advance warnings may be unavailable.';
  const limit = `${w.provider} ${w.window} limit`;
  const text = w.status === 'reached' ? `${limit} reached.`
    : w.used === undefined ? `Approaching your ${limit}.` : `${w.used}% of your ${limit} used.`;
  return w.resetsAt ? text + ' Resets ' + new Date(w.resetsAt * 1000).toLocaleString(undefined, {
    weekday: 'short', hour: 'numeric', minute: '2-digit',
  }) + '.' : text;
}

function level(w: UsageWarning) {
  if (w.status === 'reached') return 100;
  return [95, 90, 80].find(t => (w.used ?? 0) >= t) ?? 0;
}

type Notice = UsageWarning & { dismissed?: boolean };
export function UsageNotices() {
  const enabled = useSettingsStore(s => s.settings?.showUsageWarnings === true);
  const [notices, setNotices] = useState<Record<string, Notice>>({});
  useEffect(() => {
    if (!enabled) {
      setNotices({});
      return;
    }
    return window.novelEngine.usage.onWarning(w => {
      const key = w.provider + ':' + w.window;
      setNotices(current => {
        const previous = current[key];
        if (w.status !== 'clear' && previous && previous.resetsAt === w.resetsAt && level(w) <= level(previous) && previous.dismissed) return current;
        const next = { ...current };
        if (w.status === 'clear') delete next[key];
        else next[key] = w;
        if (w.provider === 'Codex' && w.status !== 'unavailable') delete next['Codex:plan'];
        return next;
      });
    });
  }, [enabled]);

  useEffect(() => {
    const expiry = Math.min(...Object.values(notices).map(w => w.resetsAt ?? Infinity));
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(() => setNotices(current => Object.fromEntries(
      Object.entries(current).filter(([, w]) => !w.resetsAt || w.resetsAt * 1000 > Date.now()),
    )), Math.min(2_147_483_647, Math.max(0, expiry * 1000 - Date.now())));
    return () => clearTimeout(timer);
  }, [notices]);

  if (!enabled) return null;
  return Object.entries(notices).map(([key, w]) => !w.dismissed && (
    <div key={key} role="alert" className="flex shrink-0 items-center gap-3 border-b border-ne-brass/30 bg-ne-brass/10 px-4 py-2 text-sm text-ne-ink">
      <span className="flex-1">{message(w)}</span>
      <button className="text-ne-brass-hi underline" onClick={() => setNotices(current => ({
        ...current, [key]: { ...w, dismissed: true },
      }))}>Dismiss</button>
    </div>
  ));
}
