import { useLayoutEffect, useRef, type RefObject } from 'react';
import { restoreScrollAnchor, type ScrollAnchor } from '../util/scrollAnchor';

/** Start restoration only after React has replaced the outgoing mode's scroller. */
export function useChapterModeScroll(view: RefObject<HTMLElement | null>, file: string, mode: string) {
  const pending = useRef<{ file: string; mode: string; place: ScrollAnchor } | null>(null);
  useLayoutEffect(() => {
    const target = pending.current;
    pending.current = null;
    if (target?.file === file && target.mode === mode) {
      return restoreScrollAnchor(() => view.current, target.place);
    }
  }, [view, file, mode]);

  return (next: string, place: ScrollAnchor | null) => {
    pending.current = place ? { file, mode: next, place } : null;
  };
}
