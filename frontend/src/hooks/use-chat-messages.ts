"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import type { MessageWithSender } from "@/lib/types/api";
import type { LocalMessage } from "@/components/chat";
import { getAuthToken } from "@/lib/utils/auth";
import { deleteMessage, editMessage, fetchMessages, sendMessage } from "@/lib/utils/api";
import { emitTypingStart, emitTypingStop } from "@/lib/socket";

/** Messages with an id starting with this prefix are local-only (not yet confirmed). */
const TEMP_ID_PREFIX = "temp-";
const MESSAGE_PAGE_SIZE = 50;

function isTempId(id: string): boolean {
  return id.startsWith(TEMP_ID_PREFIX);
}

function toLocalMessage(msg: MessageWithSender): LocalMessage {
  return {
    id: msg.id.toString(),
    content: msg.content ?? "",
    created_at: msg.created_at,
    sender_id: msg.sender_id,
    sender: msg.sender,
    status: "sent",
    isLocal: false,
    is_edited: msg.is_edited ?? false,
    is_deleted: msg.is_deleted ?? false,
    reply_to: msg.reply_to ?? null,
    reply_to_id: msg.reply_to_id != null ? msg.reply_to_id.toString() : null,
  };
}

/**
 * Combine message lists into one oldest-first list.
 *
 * Server messages are ordered by numeric id and win on duplicate ids, so a
 * fresh copy of a message replaces a stale local one. Optimistic messages
 * without a server id yet stay at the end in their existing order.
 */
function mergeMessages(existing: LocalMessage[], incoming: LocalMessage[]): LocalMessage[] {
  const byId = new Map<string, LocalMessage>();
  for (const message of existing) byId.set(message.id, message);
  for (const message of incoming) byId.set(message.id, message);

  const confirmed: LocalMessage[] = [];
  const pending: LocalMessage[] = [];
  for (const message of byId.values()) {
    if (isTempId(message.id)) {
      pending.push(message);
    } else {
      confirmed.push(message);
    }
  }
  confirmed.sort((a, b) => Number(a.id) - Number(b.id));
  return [...confirmed, ...pending];
}

/** Highest confirmed server message id currently in the list, if any. */
function newestMessageId(messages: readonly LocalMessage[]): number | null {
  let newest: number | null = null;
  for (const message of messages) {
    if (isTempId(message.id)) continue;
    const id = Number(message.id);
    if (Number.isSafeInteger(id) && id > (newest ?? 0)) newest = id;
  }
  return newest;
}

interface UseChatMessagesOptions {
  conversationId: number | null;
  currentUserId: number | null;
}

interface UseChatMessagesReturn {
  messages: LocalMessage[];
  setMessages: React.Dispatch<React.SetStateAction<LocalMessage[]>>;
  messageInput: string;
  isLoading: boolean;
  hasMoreMessages: boolean;
  isLoadingMore: boolean;
  handleInputChange: (value: string) => void;
  handleSendMessage: (e: React.FormEvent<HTMLFormElement>) => Promise<void>;
  handleLoadMore: () => Promise<void>;
  handleRetry: (messageId: string) => Promise<void>;
  loadInitialMessages: () => Promise<void>;
  syncMissedMessages: () => Promise<void>;
  typingTimeoutRef: React.MutableRefObject<NodeJS.Timeout | null>;
  editingMessage: { id: string; content: string } | null;
  replyingTo: { id: string; senderName: string | null; content: string } | null;
  handleEditInit: (id: string, content: string) => void;
  handleReplyInit: (id: string, senderName: string | null, content: string) => void;
  handleCancelAction: () => void;
  handleDeleteMessage: (id: string) => Promise<void>;
}

export function useChatMessages({
  conversationId,
  currentUserId,
}: UseChatMessagesOptions): UseChatMessagesReturn {
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [messageInput, setMessageInput] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(!!conversationId);
  const [hasMoreMessages, setHasMoreMessages] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isTypingRef = useRef<boolean>(false);
  const messagesRef = useRef<LocalMessage[]>([]);
  const conversationIdRef = useRef<number | null>(conversationId);
  const isSyncingRef = useRef<boolean>(false);
  const [editingMessage, setEditingMessage] = useState<{ id: string; content: string } | null>(null);
  const [replyingTo, setReplyingTo] = useState<{
    id: string;
    senderName: string | null;
    content: string;
  } | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    conversationIdRef.current = conversationId;
    isSyncingRef.current = false;
  }, [conversationId]);

  const handleEditInit = useCallback((id: string, content: string) => {
    setEditingMessage({ id, content });
    setReplyingTo(null);
    setMessageInput(content);
  }, []);

  const handleReplyInit = useCallback((id: string, senderName: string | null, content: string) => {
    setReplyingTo({ id, senderName, content });
    setEditingMessage(null);
  }, []);

  const handleCancelAction = useCallback(() => {
    setEditingMessage(null);
    setReplyingTo(null);
    setMessageInput("");
  }, []);

  const loadInitialMessages = useCallback(async (): Promise<void> => {
    const requestConversationId = conversationId;
    if (requestConversationId === null) {
      setMessages([]);
      setHasMoreMessages(false);
      return;
    }

    setIsLoading(true);

    try {
      const token = getAuthToken();
      if (!token) {
        console.error("No auth token found");
        return;
      }

      const { messages: fetchedMessages, hasMore } = await fetchMessages(
        requestConversationId,
        token,
        MESSAGE_PAGE_SIZE,
      );
      if (conversationIdRef.current !== requestConversationId) return;

      const mapped = fetchedMessages.map(toLocalMessage);
      setMessages((prev) => mergeMessages(prev, mapped));
      setHasMoreMessages(hasMore);
    } catch (error) {
      console.error("Error loading messages:", error);
    } finally {
      if (conversationIdRef.current === requestConversationId) {
        setIsLoading(false);
      }
    }
  }, [conversationId]);

  /**
   * Fetch anything newer than the newest message already in state. Called
   * whenever the server acknowledges a room join (first open and every
   * reconnect), so messages sent while connecting or offline are not lost.
   */
  const syncMissedMessages = useCallback(async (): Promise<void> => {
    const requestConversationId = conversationId;
    if (requestConversationId === null || isSyncingRef.current) return;

    const token = getAuthToken();
    if (!token) return;

    const newestKnownId = newestMessageId(messagesRef.current);
    isSyncingRef.current = true;

    try {
      const fetched: MessageWithSender[] = [];
      let before: string | undefined;
      let newestPageHasMore = false;

      while (true) {
        const { messages: page, hasMore } = await fetchMessages(
          requestConversationId,
          token,
          MESSAGE_PAGE_SIZE,
          before,
        );
        if (before === undefined) newestPageHasMore = hasMore;
        fetched.push(...page);

        const oldest = page[0];
        if (!oldest || !hasMore) break;
        // No baseline yet (for example the initial load failed): the latest
        // page is enough.
        if (newestKnownId === null) break;
        // We walked back far enough to overlap history we already have.
        if (Number(oldest.id) <= newestKnownId) break;
        before = oldest.id.toString();
      }

      if (conversationIdRef.current !== requestConversationId) return;

      if (newestKnownId === null) {
        setHasMoreMessages(newestPageHasMore);
      }

      const missed = fetched.filter(
        (message) => newestKnownId === null || Number(message.id) > newestKnownId,
      );
      if (missed.length === 0) return;

      setMessages((prev) => mergeMessages(prev, missed.map(toLocalMessage)));
    } catch (error) {
      console.error("Error syncing missed messages:", error);
    } finally {
      if (conversationIdRef.current === requestConversationId) {
        isSyncingRef.current = false;
      }
    }
  }, [conversationId]);

  const handleInputChange = useCallback(
    (value: string): void => {
      setMessageInput(value);

      if (conversationId === null) return;

      if (value.trim() && !isTypingRef.current) {
        isTypingRef.current = true;
        emitTypingStart(conversationId);
      }

      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

      typingTimeoutRef.current = setTimeout(() => {
        if (conversationId !== null && isTypingRef.current) {
          isTypingRef.current = false;
          emitTypingStop(conversationId);
        }
      }, 2000);

      if (!value.trim() && isTypingRef.current) {
        isTypingRef.current = false;
        emitTypingStop(conversationId);
      }
    },
    [conversationId],
  );

  const handleLoadMore = useCallback(async (): Promise<void> => {
    if (conversationId === null || isLoadingMore || messages.length === 0) return;

    setIsLoadingMore(true);
    try {
      const token = getAuthToken();
      if (!token) {
        console.error("No auth token found");
        return;
      }
      const oldestMessage = messages[0];
      const { messages: olderMessages, hasMore } = await fetchMessages(
        conversationId,
        token,
        MESSAGE_PAGE_SIZE,
        oldestMessage?.id,
      );

      if (olderMessages.length > 0) {
        setMessages((prev) => mergeMessages(prev, olderMessages.map(toLocalMessage)));
        setHasMoreMessages(hasMore);
      } else {
        setHasMoreMessages(false);
      }
    } catch (error) {
      console.error("Error loading more messages:", error);
    } finally {
      setIsLoadingMore(false);
    }
  }, [conversationId, isLoadingMore, messages]);

  const handleSendMessage = useCallback(
    async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
      e.preventDefault();

      if (conversationId === null || !messageInput.trim() || currentUserId === null) return;

      const content = messageInput.trim();

      if (editingMessage) {
        const token = getAuthToken();
        if (!token) {
          console.error("No auth token found");
          return;
        }
        try {
          const updated = await editMessage(conversationId, editingMessage.id, content, token);
          setMessages((prev) =>
            prev.map((msg) => (msg.id === editingMessage.id ? { ...toLocalMessage(updated) } : msg)),
          );
          handleCancelAction();
        } catch (error) {
          console.error("Edit failed", error);
        }
        return;
      }

      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (isTypingRef.current) {
        isTypingRef.current = false;
        emitTypingStop(conversationId);
      }

      const tempId = `${TEMP_ID_PREFIX}${Date.now()}`;

      // Resolve parent id up-front and refuse temp ids.
      const parentId = replyingTo && !isTempId(replyingTo.id) ? replyingTo.id : undefined;

      const localMessage: LocalMessage = {
        id: tempId,
        content,
        created_at: new Date().toISOString(),
        sender_id: currentUserId,
        sender: { id: currentUserId, name: null, avatar_url: null },
        status: "sending",
        isLocal: true,
        reply_to: replyingTo ? { content: replyingTo.content, sender: { name: replyingTo.senderName } } : null,
        reply_to_id: parentId ?? null,
      };

      setMessageInput("");
      setMessages((prev) => [...prev, localMessage]);

      try {
        const token = getAuthToken();
        if (!token) {
          throw new Error("No auth token found");
        }

        const sentMessage = await sendMessage(conversationId, content, token, parentId);

        // Replace only the temp message; if the socket already inserted the
        // real one, the socket handler owns it.
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== tempId) return msg;
            return {
              ...toLocalMessage(sentMessage),
              isLocal: true,
              // Preserve reply metadata if the server response omitted it.
              reply_to: sentMessage.reply_to ?? msg.reply_to ?? null,
              reply_to_id:
                sentMessage.reply_to_id != null ? sentMessage.reply_to_id.toString() : (msg.reply_to_id ?? null),
            };
          }),
        );

        handleCancelAction();
      } catch (error) {
        console.error("Error sending message:", error);
        setMessages((prev) => prev.map((msg) => (msg.id === tempId ? { ...msg, status: "failed" as const } : msg)));
        // Keep replyingTo so the retry path can still send the parent id.
      }
    },
    [conversationId, messageInput, currentUserId, editingMessage, handleCancelAction, replyingTo],
  );

  const handleDeleteMessage = useCallback(
    async (id: string) => {
      if (isTempId(id)) {
        setMessages((prev) => prev.filter((msg) => msg.id !== id));
        return;
      }
      if (!conversationId) return;
      try {
        const token = getAuthToken();
        if (!token) throw new Error("No auth token found");
        await deleteMessage(conversationId, id, token);
        setMessages((prev) => prev.map((msg) => (msg.id === id ? { ...msg, is_deleted: true, content: "" } : msg)));
      } catch (error) {
        console.error("Delete failed", error);
      }
    },
    [conversationId],
  );

  const handleRetry = useCallback(
    async (messageId: string): Promise<void> => {
      const failedMessage = messages.find((msg) => msg.id === messageId && msg.status === "failed");
      if (!failedMessage || conversationId === null) return;

      const token = getAuthToken();
      if (!token) {
        console.error("No auth token found");
        return;
      }

      setMessages((prev) => prev.map((msg) => (msg.id === messageId ? { ...msg, status: "sending" as const } : msg)));

      try {
        const sentMessage = await sendMessage(
          conversationId,
          failedMessage.content,
          token,
          failedMessage.reply_to_id ?? undefined,
        );
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== messageId) return msg;
            return {
              ...toLocalMessage(sentMessage),
              isLocal: true,
              reply_to: sentMessage.reply_to ?? msg.reply_to ?? null,
              reply_to_id:
                sentMessage.reply_to_id != null ? sentMessage.reply_to_id.toString() : (msg.reply_to_id ?? null),
            };
          }),
        );
      } catch (error) {
        console.error("Error retrying message:", error);
        setMessages((prev) => prev.map((msg) => (msg.id === messageId ? { ...msg, status: "failed" as const } : msg)));
      }
    },
    [conversationId, messages],
  );

  return {
    messages,
    setMessages,
    messageInput,
    isLoading,
    hasMoreMessages,
    isLoadingMore,
    handleInputChange,
    handleSendMessage,
    handleLoadMore,
    handleRetry,
    loadInitialMessages,
    syncMissedMessages,
    typingTimeoutRef,
    editingMessage,
    replyingTo,
    handleEditInit,
    handleReplyInit,
    handleCancelAction,
    handleDeleteMessage,
  };
}
