import { useState } from 'react';

type HSV = { hue: number; saturation: number; value: number };

function fromHex(hex: string): HSV {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  const sector = range === 0 ? 0 : max === r ? (g - b) / range
    : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  return { hue: (sector * 60 + 360) % 360, saturation: max ? 100 * range / max : 0, value: max * 100 };
}

function toHex({ hue, saturation, value }: HSV): string {
  const channel = (offset: number) => {
    const k = (offset + hue / 60) % 6;
    const intensity = value / 100 * (1 - saturation / 100 * Math.max(0, Math.min(k, 4 - k, 1)));
    return Math.round(255 * intensity).toString(16).padStart(2, '0');
  };
  return '#' + channel(5) + channel(3) + channel(1);
}

export function ColorPicker({ initial, onChange }: { initial: string; onChange: (hex: string) => void }) {
  // Retain hue when saturation or brightness reaches zero.
  const [hsv, setHsv] = useState(() => fromHex(initial));
  const [hex, setHex] = useState(initial);
  const sliders = [
    { id: 'hue', label: 'Hue', max: 360, gradient: 'red, yellow, lime, cyan, blue, magenta, red' },
    { id: 'saturation', label: 'Saturation', max: 100,
      gradient: '#fff, ' + toHex({ ...hsv, saturation: 100, value: 100 }) },
    { id: 'value', label: 'Value', max: 100, gradient: '#000, ' + toHex({ ...hsv, value: 100 }) },
  ] as const;

  return (
    <div className="space-y-3 text-sm text-ne-ink">
      {sliders.map(({ id, label, max, gradient }) => (
        <label key={id} className="grid grid-cols-[5rem_1fr_3rem] items-center gap-3">
          {label}
          <input
            type="range"
            aria-label={label}
            className="h-3 w-full min-w-0 cursor-pointer appearance-none rounded-full border border-ne-line accent-ne-ink"
            style={{ background: 'linear-gradient(to right, ' + gradient + ')' }}
            min={0}
            max={max}
            value={Math.round(hsv[id])}
            onChange={e => {
              const next = { ...hsv, [id]: e.target.valueAsNumber };
              setHsv(next);
              setHex(toHex(next));
              onChange(toHex(next));
            }}
          />
          <span className="text-right text-xs tabular-nums">{Math.round(hsv[id])}{id === 'hue' ? '°' : '%'}</span>
        </label>
      ))}
      <label className="flex items-center gap-3">
        <span className="w-20">Hex</span>
        <input
          className="w-28 rounded-md border border-ne-line bg-ne-bg0 px-2 py-1 font-mono"
          value={hex}
          maxLength={7}
          required
          pattern="#?[0-9a-fA-F]{6}"
          title="Enter a six-digit hex color"
          onChange={e => {
            const text = e.target.value;
            setHex(text);
            if (/^#?[0-9a-f]{6}$/i.test(text)) {
              const color = '#' + text.replace('#', '').toLowerCase();
              setHsv(fromHex(color));
              onChange(color);
            }
          }}
        />
        <span className="h-6 w-6 rounded-full border border-ne-line" style={{ backgroundColor: toHex(hsv) }} />
      </label>
    </div>
  );
}
