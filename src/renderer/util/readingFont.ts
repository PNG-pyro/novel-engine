export const readingFonts = [
  { id: 'fraunces', name: 'Fraunces (default)', family: 'var(--ne-serif)' },
  { id: 'inter', name: 'Inter', family: 'var(--ne-ui)' },
  { id: 'jetbrains', name: 'JetBrains Mono', family: 'var(--ne-mono)' },
  { id: 'serif', name: 'System serif', family: 'serif' },
  { id: 'sans', name: 'System sans-serif', family: 'sans-serif' },
];

export function readingFamily(id: string | undefined): string {
  if (typeof id === 'string' && id.startsWith('local:') && id.length > 6) {
    // Quote the family as a single CSS string, even for names containing commas.
    return JSON.stringify(id.slice(6)) + ', var(--ne-serif)';
  }
  return readingFonts.find(font => font.id === id)?.family ?? readingFonts[0].family;
}
