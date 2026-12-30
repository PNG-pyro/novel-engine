type Props = {
  chapters: readonly { slug: string; title?: string }[];
  selected: string | null;
  onSelect: (slug: string) => void;
  label?: (slug: string) => string;
};

export function ChapterNavigation({ chapters, selected, onSelect, label }: Props) {
  const index = chapters.findIndex(chapter => chapter.slug === selected);
  if (index < 0 || chapters.length < 2) return null;

  return (
    <nav aria-label="Chapter navigation" className="flex shrink-0 justify-between border-t border-ne-line-soft px-3 py-1">
      {([-1, 1] as const).map(step => {
        const target = chapters[index + step];
        const direction = step === -1 ? 'Previous' : 'Next';
        return (
          <button
            key={direction}
            type="button"
            aria-label={direction + ' chapter'}
            title={target && direction + ' — ' + (target.title ?? label?.(target.slug) ?? target.slug)}
            disabled={!target}
            onClick={() => target && onSelect(target.slug)}
            className="rounded-md px-2 py-1 text-xs font-medium text-ne-ink-dim enabled:hover:bg-ne-bg2 enabled:hover:text-ne-brass-hi disabled:opacity-40"
          >
            {step === -1 ? '← Previous' : 'Next →'}
          </button>
        );
      })}
    </nav>
  );
}
