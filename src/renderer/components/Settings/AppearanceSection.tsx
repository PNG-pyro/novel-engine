import { paletteShortcut, paletteShortcuts } from '../../util/paletteShortcut';
import { ReadingFontPicker } from './ReadingFontPicker';
import { useState } from 'react';
import { useSettingsStore } from '../../stores/settingsStore';
import { contrast, palette, themeTokens, type Mode, type Slot } from '../../util/themeColors';
import { DEFAULT_TEXT_SIZE, TEXT_SIZES, textSizePt } from '../../hooks/useTheme';
import { ColorPicker } from './ColorPicker';

const modes = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'Auto (System)' },
] as const;
const slots = [
  { id: 'primary', label: 'Primary', role: 'background' },
  { id: 'secondary', label: 'Secondary', role: 'accent' },
] as const;

export function AppearanceSection() {
  const { settings, update } = useSettingsStore();
  const [editing, setEditing] = useState<{ mode: Mode; slot: Slot; hex: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const colors = settings?.themeColors;
  const preview = editing && {
    ...palette(colors, editing.mode),
    [editing.slot]: editing.hex,
  };

  async function save(mode: Mode, slot?: Slot, hex?: string) {
    const next = { ...colors };
    if (slot && hex) next[mode] = { ...next[mode], [slot]: hex };
    else delete next[mode];
    setBusy(true);
    setError('');
    await update({ themeColors: next });
    setBusy(false);
    const saved = palette(useSettingsStore.getState().settings?.themeColors, mode);
    const expected = palette(next, mode);
    if (saved.primary !== expected.primary || saved.secondary !== expected.secondary) {
      setError('Could not save the colors. Try again.');
      return;
    }
    setEditing(null);
  }

  return (
    <section className="space-y-3 text-ne-ink">
      <h3 className="text-lg font-semibold">Appearance</h3>
      <label className="flex items-center justify-between gap-3 rounded-xl border border-ne-line bg-ne-bg1 px-4 py-3 text-sm">
        Text size
        <select
          className="rounded-md border border-ne-line bg-ne-bg2 px-3 py-1.5 text-ne-ink"
          value={textSizePt(settings?.textSizePt)}
          disabled={busy}
          onChange={e => void update({ textSizePt: Number(e.target.value) })}
        >
          {TEXT_SIZES.map(size => (
            <option key={size} value={size}>{size} pt{size === DEFAULT_TEXT_SIZE ? ' (default)' : ''}</option>
          ))}
        </select>
      </label>
      <ReadingFontPicker />
      <label className="flex items-center justify-between gap-3 rounded-xl border border-ne-line bg-ne-bg1 px-4 py-3 text-sm">
        Command palette shortcut
        <select
          className="rounded-md border border-ne-line bg-ne-bg2 px-3 py-1.5 text-ne-ink"
          value={paletteShortcut(settings?.paletteShortcut)}
          disabled={busy}
          onChange={e => void update({ paletteShortcut: e.target.value as keyof typeof paletteShortcuts })}
        >
          {Object.entries(paletteShortcuts).map(([key, label]) => (
            <option key={key} value={key}>{label}{key === 'k' ? ' (default)' : ''}</option>
          ))}
        </select>
      </label>
      <p className="text-sm text-ne-ink-dim">Primary sets the background. Secondary sets the accent for buttons and highlights.</p>
      <div className="divide-y divide-ne-line rounded-xl border border-ne-line bg-ne-bg1 px-4">
        {modes.map(({ value, label }) => (
          <div key={value} className="flex flex-wrap items-center gap-3 py-3">
            <label className="mr-auto flex cursor-pointer items-center gap-3 text-sm">
              <input
                type="radio" name="theme" value={value}
                className="h-4 w-4 accent-ne-brass"
                checked={(settings?.theme ?? 'dark') === value}
                disabled={busy}
                onChange={() => void update({ theme: value })}
              />
              {label}
            </label>
            {value === 'system' ? (
              <span className="text-xs text-ne-ink-dim">Uses your Dark or Light colors as the system changes.</span>
            ) : (
              <>
                {slots.map(({ id, label: name, role }) => {
                  const hex = palette(colors, value)[id];
                  const active = editing?.mode === value && editing.slot === id;
                  return (
                    <button
                      key={id} type="button" disabled={busy}
                      aria-label={`${label} ${name} color`} aria-expanded={active}
                      title={`${label} ${role} · ${hex}`}
                      className="flex items-center gap-2 rounded-md p-1 text-xs text-ne-ink-dim hover:text-ne-ink"
                      onClick={() => {
                        setError('');
                        setEditing(active ? null : { mode: value, slot: id, hex });
                      }}
                    >
                      <span className={`h-6 w-6 rounded-full border border-ne-ink/30 ${active ? 'ring-2 ring-ne-ink' : ''}`}
                        style={{ backgroundColor: active ? editing.hex : hex }} />
                      {name}
                    </button>
                  );
                })}
                <button type="button" disabled={busy || !colors?.[value]} aria-label={`Reset ${label} colors`}
                  className="rounded px-2 py-1 text-xs text-ne-ink hover:underline disabled:opacity-40"
                  onClick={() => void save(value)}>Reset</button>
              </>
            )}
          </div>
        ))}
      </div>
      {editing && preview && (
        <form
          className="space-y-4 rounded-xl border border-ne-line bg-ne-bg1 p-4"
          onSubmit={e => { e.preventDefault(); void save(editing.mode, editing.slot, editing.hex); }}
          onKeyDown={e => { if (e.key === 'Escape') setEditing(null); }}
        >
          <div className="flex items-center justify-between rounded-lg border border-ne-line px-4 py-3"
            style={{
              backgroundColor: preview.primary,
              color: themeTokens(editing.mode, { [editing.mode]: preview })['--ne-ink']
                ?? (editing.mode === 'dark' ? '#ece4d6' : '#2b2620'),
            }}>
            <span className="font-ne-serif text-lg">Your bookshelf</span>
            <span className="rounded-md px-3 py-1 text-xs font-semibold"
              style={{ backgroundColor: preview.secondary, color: preview.primary }}>New Book</span>
          </div>
          <h4 className="text-sm font-semibold capitalize">{editing.mode} · {editing.slot}</h4>
          <ColorPicker key={editing.mode + editing.slot} initial={palette(colors, editing.mode)[editing.slot]}
            onChange={hex => setEditing({ ...editing, hex })} />
          {contrast(preview.primary, preview.secondary) < 4.5 && (
            <p role="status" className="text-xs text-ne-ink-dim">Low contrast. Try a lighter or darker accent to make buttons easier to read.</p>
          )}
          <div className="flex items-center justify-end gap-3 text-sm">
            <button type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
            <button type="submit" disabled={busy} className="rounded-md bg-ne-ink px-3 py-1.5 font-medium text-ne-bg0">Apply color</button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
