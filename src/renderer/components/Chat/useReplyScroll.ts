import { useLayoutEffect, useRef } from 'react';
import type { Message } from '@domain/types';

/** Follow short replies, then leave the first line in view for manual reading. */
export function useReplyScroll(messages: Message[], streaming: boolean, conversationId?: string | null) {
  const containerRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const previous = useRef<{ conversationId?: string | null; id?: string } | null>(null);
  const last = messages.at(-1);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prior = previous.current;
    const opening = !prior || prior.conversationId !== conversationId;
    const sent = last?.role === 'user' && last.id !== prior?.id;
    previous.current = { conversationId, id: last?.id };
    if (opening || sent) following.current = true;

    // Both live and saved bubbles mark their outer edge. Re-measure after
    // streaming ends because the saved Markdown can have a different height.
    const reply = streaming
      ? container.querySelector<HTMLElement>(':scope > [data-live-reply]')
      : last?.role === 'assistant'
        ? Array.from(container.querySelectorAll<HTMLElement>(':scope > [data-saved-reply]')).at(-1)
        : null;

    function follow() {
      if (!container || !following.current) return;
      if (!reply) {
        container.scrollTop = container.scrollHeight;
        return;
      }
      const remaining = reply.getBoundingClientRect().top - container.getBoundingClientRect().top;
      // Never pull the reader back up if they have scrolled into the reply.
      if (remaining > 0) {
        container.scrollTop = Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + remaining);
      }
    }

    if (opening && !streaming) container.scrollTop = container.scrollHeight;
    else follow();

    function onScroll() {
      if (container) following.current = container.scrollHeight - container.clientHeight - container.scrollTop <= 2;
    }
    container.addEventListener('scroll', onScroll);
    // Observe layout instead of re-rendering the entire list for every token.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow);
    observer?.observe(container);
    if (streaming && reply) observer?.observe(reply);
    return () => {
      container.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [conversationId, last?.id, last?.role, streaming]);

  return containerRef;
}
