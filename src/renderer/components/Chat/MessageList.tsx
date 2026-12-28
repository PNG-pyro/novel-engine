import { useReplyScroll } from './useReplyScroll';
import { Fragment, useEffect, useState } from 'react';
import type { ConversationSummary } from '@domain/compaction';
import { SummaryDivider } from './SummaryDivider';
import { useChatStore } from '../../stores/chatStore';
import { MessageBubble } from './MessageBubble';
import { StreamingMessage } from './StreamingMessage';
import type { Message } from '@domain/types';
import { retryableMessage } from '../../util/retryTurn';

export function MessageList({
  hideStreaming = false,
  onRetry,
}: {
  hideStreaming?: boolean;
  /** Send the writer's last message again after its turn was interrupted. */
  onRetry?: (message: Message) => void;
}): React.ReactElement {
  // Granular selectors — DO NOT subscribe to streamBuffer/thinkingBuffer here.
  // StreamingMessage handles its own subscriptions. Subscribing here would
  // re-render every MessageBubble on every streaming delta.
  const messages = useChatStore((s) => s.messages);
  const isStreaming = useChatStore((s) => s.isStreaming);
  const messageToolActivity = useChatStore((s) => s.messageToolActivity);
  const activeConversationId = useChatStore((s) => s.activeConversation?.id ?? null);

  // A compacted conversation: where the agent's summary takes over.
  const [summary, setSummary] = useState<ConversationSummary | null>(null);
  useEffect(() => {
    let live = true;
    if (!activeConversationId) {
      setSummary(null);
      return;
    }
    void window.novelEngine.chat
      .getSummary(activeConversationId)
      .then((s) => live && setSummary(s))
      .catch(() => live && setSummary(null));
    return () => {
      live = false;
    };
  }, [activeConversationId, messages.length]);

  const retryable = onRetry ? retryableMessage(messages, isStreaming) : null;

  const containerRef = useReplyScroll(messages, isStreaming && !hideStreaming, activeConversationId);

  return (
    <div ref={containerRef} className="flex-1 overflow-y-auto py-4">
      {messages.map((message) => (
        <Fragment key={message.id}>
          <MessageBubble
            message={message}
            toolActivity={messageToolActivity[message.id]}
            onRetry={retryable?.id === message.id && onRetry ? () => onRetry(message) : undefined}
          />
          {summary && summary.conversationId === activeConversationId && summary.coversThroughMessageId === message.id && (
            <SummaryDivider summary={summary} />
          )}
        </Fragment>
      ))}

      {!hideStreaming && <StreamingMessage />}
    </div>
  );
}
