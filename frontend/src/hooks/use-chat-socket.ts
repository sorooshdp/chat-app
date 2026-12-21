"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { LocalMessage } from "@/components/chat";
import {
  connectSocket,
  joinConversation,
  leaveConversation,
  onNewMessage,
  onTypingStart,
  onTypingStop,
  TypingEvent,
  onConversationJoined,
  onMessageUpdated,
  onMessageDeleted,
} from "@/lib/socket";
import type { MessageWithSender } from "@/lib/types/api";

interface UseChatSocketOptions {
  conversationId: number | null;
  currentUserId: number | null;
  setMessages: React.Dispatch<React.SetStateAction<LocalMessage[]>>;
  onScrollToBottom: () => void;
  /** Called whenever the server confirms this conversation room is joined. */
  onRoomJoined: () => void;
  typingTimeoutRef: React.MutableRefObject<NodeJS.Timeout | null>;
}

interface UseChatSocketReturn {
  typingUsers: Set<number>;
  isTyping: boolean;
}

export function useChatSocket({
  conversationId,
  currentUserId,
  setMessages,
  onScrollToBottom,
  onRoomJoined,
  typingTimeoutRef,
}: UseChatSocketOptions): UseChatSocketReturn {
  const [typingUsers, setTypingUsers] = useState<Set<number>>(new Set());
  const onRoomJoinedRef = useRef(onRoomJoined);

  useEffect(() => {
    onRoomJoinedRef.current = onRoomJoined;
  });

  const processIncomingMessage = useCallback(
    (newMsg: MessageWithSender): void => {
      if (newMsg.conversation_id !== conversationId) return;

      const processedMessage: LocalMessage = {
        id: newMsg.id.toString(),
        content: newMsg.content ?? "",
        created_at: newMsg.created_at,
        sender_id: newMsg.sender_id,
        sender: newMsg.sender ?? {
          id: newMsg.sender_id,
          name: null,
          avatar_url: null,
        },
        status: "sent",
        isLocal: false,
        is_edited: false,
        is_deleted: false,
        reply_to: newMsg.reply_to ?? null,
        reply_to_id: newMsg.reply_to_id != null ? newMsg.reply_to_id.toString() : null,
      };

      setMessages((prev) => {
        // Idempotency: if the real message is already in the list, do nothing.
        const existsById = prev.some((msg) => msg.id === processedMessage.id);
        if (existsById) return prev;

        // Reply previews are resolved from `reply_to` / `reply_to_id` at render
        // time in MessageList, so both participants render the quote even when
        // the socket payload only carries the parent id.
        // Replace the optimistic message if one matches.
        const localMessageIndex = prev.findIndex(
          (msg) =>
            msg.isLocal &&
            msg.sender_id === processedMessage.sender_id &&
            msg.content === processedMessage.content &&
            msg.status === "sending",
        );

        if (localMessageIndex !== -1) {
          const updated = [...prev];
          const optimistic = updated[localMessageIndex]!;
          updated[localMessageIndex] = {
            ...processedMessage,
            reply_to: processedMessage.reply_to ?? optimistic.reply_to ?? null,
            reply_to_id: processedMessage.reply_to_id ?? optimistic.reply_to_id ?? null,
          };
          return updated;
        }

        return [...prev, processedMessage];
      });

      setTypingUsers((prev) => {
        const next = new Set(prev);
        next.delete(newMsg.sender_id);
        return next;
      });

      onScrollToBottom();
    },
    [conversationId, setMessages, onScrollToBottom],
  );

  useEffect(() => {
    if (!conversationId || currentUserId === null) return;

    // connectSocket() must run before any on*() subscription, otherwise
    // those subscriptions attach to a null socket and silently no-op.
    try {
      connectSocket();
    } catch (error) {
      console.error("Failed to connect socket:", error);
      return;
    }

    const unsubscribeUpdate = onMessageUpdated((updatedMsg: MessageWithSender) => {
      if (updatedMsg.conversation_id !== conversationId) return;
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === updatedMsg.id.toString()
            ? {
                ...msg,
                content: updatedMsg.content ?? "",
                is_edited: true,
              }
            : msg,
        ),
      );
    });

    const unsubscribeDelete = onMessageDeleted((data: { id: string | number }) => {
      setMessages((prev) =>
        prev.map((msg) => (msg.id === data.id.toString() ? { ...msg, content: "", is_deleted: true } : msg)),
      );
    });

    const unsubscribe = onNewMessage(processIncomingMessage);

    const unsubscribeTypingStart = onTypingStart((event: TypingEvent) => {
      if (event.conversationId !== conversationId) return;
      if (event.userId === currentUserId) return;
      setTypingUsers((prev) => new Set(prev).add(event.userId));
    });

    const unsubscribeTypingStop = onTypingStop((event: TypingEvent) => {
      if (event.conversationId !== conversationId) return;
      setTypingUsers((prev) => {
        const next = new Set(prev);
        next.delete(event.userId);
        return next;
      });
    });

    const unsubscribeJoined = onConversationJoined(conversationId, () => {
      onRoomJoinedRef.current();
    });

    // Join only after every listener is attached. The server acks once the
    // room is live, and `onRoomJoined` then fetches anything missed in the gap.
    joinConversation(conversationId);

    return () => {
      unsubscribe();
      unsubscribeTypingStart();
      unsubscribeTypingStop();
      unsubscribeUpdate();
      unsubscribeDelete();
      unsubscribeJoined();
      leaveConversation(conversationId);
      setTypingUsers(new Set());

      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
    };
  }, [conversationId, currentUserId, processIncomingMessage, setMessages, typingTimeoutRef]);

  return {
    typingUsers,
    isTyping: typingUsers.size > 0,
  };
}
