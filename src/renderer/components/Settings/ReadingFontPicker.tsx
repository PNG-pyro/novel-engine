import { useState } from 'react';
import { useSettingsStore } from '../../stores/settingsStore';
import { readingFamily, readingFonts } from '../../util/readingFont';

type FontWindow = Window & { queryLocalFonts?: () => Promise<{ family: string }[]> };

export function ReadingFontPicker() {
  const saved = useSettingsStore(s => s.settings?.readingFont);
  const update = useSettingsStore(s => s.update);
  const [installed, setInstalled] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const local = typeof saved === 'string' && saved.startsWith('local:') ? saved.slice(6) : '';
  const selected = local || readingFonts.some(font => font.id === saved) ? saved : readingFonts[0].id;
  const fontWindow = window as FontWindow;

  async function listFonts() {
    if (!fontWindow.queryLocalFonts) return;
    setLoading(true);
    setError('');
    try {
      const fonts = await fontWindow.queryLocalFonts();
      const names = [...new Set(fonts.map(font => font.family).filter(Boolean))];
      setInstalled(names.sort((a, b) => a.localeCompare(b)));
      if (!names.length) setError('No installed fonts were found.');
    } catch {
      setError('Could not list installed fonts. The built-in choices are still available.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-ne-line bg-ne-bg1 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="reading-font" className="mr-auto">Reading font</label>
        {fontWindow.queryLocalFonts && !installed.length && (
          <button type="button" disabled={loading} onClick={listFonts} className="text-xs text-ne-ink-dim underline">
            {loading ? 'Loading…' : 'Show installed fonts'}
          </button>
        )}
        <select
          id="reading-font"
          className="min-w-0 max-w-full rounded-md border border-ne-line bg-ne-bg2 px-3 py-1.5 text-ne-ink"
          value={selected}
          onChange={e => void update({ readingFont: e.target.value })}
        >
          {readingFonts.map(font => <option key={font.id} value={font.id}>{font.name}</option>)}
          {local && !installed.includes(local) && <option value={saved}>{local}</option>}
          {installed.length > 0 && (
            <optgroup label="Installed fonts">
              {installed.map(name => <option key={name} value={'local:' + name}>{name}</option>)}
            </optgroup>
          )}
        </select>
      </div>
      {error && <p role="status" className="text-xs text-ne-ink-dim">{error}</p>}
      <p className="rounded-lg bg-ne-bg0 px-4 py-3 text-[16.5px] leading-[1.78]" style={{ fontFamily: readingFamily(selected) }}>
        The rain had stopped. From the kitchen window, she could see a single light across the bay.
      </p>
      <p className="text-xs text-ne-ink-dim">Applies to Reader and the formatted editor. RAW and exports keep their own fonts.</p>
    </div>
  );
}
