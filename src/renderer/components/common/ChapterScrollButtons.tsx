import { useEffect, useRef, type RefObject } from 'react';
import { Icon } from './Icon';

type Props = {
  viewRef: RefObject<HTMLDivElement | null>;
  book: string;
  path: string | null;
  mode: 'reader' | 'editor' | 'raw';
};

/** Each mounted pane remembers its own offsets. Mode switches on the same
 * chapter use the existing paragraph anchors instead of copying pixel offsets. */
export function ChapterScrollButtons({ viewRef, book, path, mode }: Props) {
  const offsets = useRef(new Map<string, number>());
  const previous = useRef<string | null>(null);
  const file = path && JSON.stringify([book, path]);
  const key = file && mode + file;

  useEffect(() => {
    const view = viewRef.current;
    const changedFile = file !== previous.current;
    previous.current = file;
    if (!view || !key) return;

    const remember = (event: Event) => {
      const root = event.target;
      if (root instanceof HTMLElement && root.hasAttribute('data-scroll-root')) {
        offsets.current.set(key, Math.max(0, root.scrollTop - Number(root.dataset.scrollInset || 0)));
      }
    };
    view.addEventListener('scroll', remember, true);

    // A new chapter mounts a fresh scroller. Wait for the file read and
    // editor mount before applying a saved position, even in a hidden pane.
    const offset = changedFile && offsets.current.get(key);
    let content: MutationObserver | undefined;
    let size: ResizeObserver | undefined;
    function restore() {
      const root = view?.querySelector<HTMLElement>('[data-scroll-root]');
      if (!root || !offset || !(root instanceof HTMLTextAreaElement || root.querySelector('[data-prose-root]'))) return;
      content?.disconnect();
      if (!root.clientHeight && typeof ResizeObserver !== 'undefined') {
        size ??= new ResizeObserver(restore);
        size.observe(root);
        return;
      }
      size?.disconnect();
      root.scrollTop = offset + Number(root.dataset.scrollInset || 0);
    }
    if (offset) {
      content = new MutationObserver(restore);
      content.observe(view, { childList: true, subtree: true });
      restore();
    }
    return () => {
      content?.disconnect();
      size?.disconnect();
      view.removeEventListener('scroll', remember, true);
    };
  }, [viewRef, file, key]);

  function jump(bottom: boolean) {
    const root = viewRef.current?.querySelector<HTMLElement>('[data-scroll-root]');
    if (!root) return;
    root.scrollTop = bottom ? root.scrollHeight : 0;
  }

  return (
    <div className="flex shrink-0 overflow-hidden rounded-md border border-ne-line bg-ne-bg2">
      {(['top', 'bottom'] as const).map(edge => (
        <button
          key={edge}
          type="button"
          title={`Scroll to ${edge}`}
          aria-label={`Scroll to ${edge}`}
          onMouseDown={event => event.preventDefault()}
          onClick={() => jump(edge === 'bottom')}
          className="p-1.5 text-ne-ink-dim transition-colors hover:bg-ne-bg1 hover:text-ne-brass-hi"
        >
          <Icon name={edge === 'top' ? 'arrowUp' : 'arrowDown'} size={13} strokeWidth={2} />
        </button>
      ))}
    </div>
  );
}
