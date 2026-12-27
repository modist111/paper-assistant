"use client";

import { useState, useCallback, useRef } from "react";
import type { ChatMessage, SourceReference, CitationCheck } from "@/types";
import { readChatEvents } from "@/lib/chat/stream";

interface UseChatOptions {
  /** 论文 ID */
  paperId: string;
  /** 对话初始化消息 */
  initialMessages?: ChatMessage[];
}

interface UseChatReturn {
  /** 消息列表 */
  messages: ChatMessage[];
  /** 是否正在生成回复 */
  isLoading: boolean;
  /** 当前来源引用 */
  sources: SourceReference[];
  /** 错误信息 */
  error: string | null;
  /** 发送消息 */
  sendMessage: (content: string) => Promise<void>;
  /** 清空消息 */
  clearMessages: () => void;
}

/**
 * 聊天状态管理 Hook
 * 处理 SSE 流式响应
 */
export function useChat({
  paperId,
  initialMessages = [],
}: UseChatOptions): UseChatReturn {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [isLoading, setIsLoading] = useState(false);
  const [sources, setSources] = useState<SourceReference[]>([]);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const sendMessage = useCallback(
    async (content: string) => {
      if (!content.trim() || isLoading) return;

      setError(null);

      // 添加用户消息
      const userMessage: ChatMessage = {
        id: `user_${Date.now()}`,
        role: "user",
        content,
      };

      setMessages((prev) => [...prev, userMessage]);
      setIsLoading(true);

      // 创建 AbortController
      const abortController = new AbortController();
      abortControllerRef.current = abortController;
      let timedOut = false;
      const timeoutId = setTimeout(() => {
        timedOut = true;
        abortController.abort();
      }, 90_000);

      try {
        // 构建对话历史
        const history = messages
          .filter((m) => m.role === "user" || m.role === "assistant")
          .slice(-10) // 最近 10 条
          .map((m) => ({ role: m.role, content: m.content }));

        // 发送请求到 /api/chat
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            paperId,
            question: content,
            history,
          }),
          signal: abortController.signal,
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(errData.error || `HTTP ${response.status}`);
        }

        // 处理 SSE 流
        if (!response.body) throw new Error("无法读取响应流");
        let assistantContent = "";
        let messageSources: SourceReference[] = [];
        let citationCheck: CitationCheck | undefined;

        // 创建占位消息
        const assistantId = `assistant_${Date.now()}`;
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: "assistant",
            content: "",
          },
        ]);

        for await (const event of readChatEvents(response.body)) {
          if (event.type === "sources") {
            messageSources = event.sources;
            setSources(messageSources);
          } else if (event.type === "chunk") {
            assistantContent += event.content;
            setMessages((previous) => previous.map((message) => message.id === assistantId
              ? { ...message, content: assistantContent } : message));
          } else if (event.type === "done") {
            citationCheck = event.citation_check;
          } else if (event.type === "error") {
            throw new Error(event.message);
          }
        }

        // 更新最终消息
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: assistantContent, sources: messageSources, citation_check: citationCheck }
              : m
          )
        );
      } catch (err) {
        if (timedOut) {
          setError("回答超时，请检查 LLM_API_BASE_URL、LLM_MODEL 和网络连接");
          return;
        }
        if ((err as Error).name === "AbortError") return;
        const message =
          err instanceof Error ? err.message : "发送失败";
        setError(message);
      } finally {
        clearTimeout(timeoutId);
        setIsLoading(false);
        abortControllerRef.current = null;
      }
    },
    [paperId, messages, isLoading]
  );

  const clearMessages = useCallback(() => {
    // 取消正在进行的请求
    abortControllerRef.current?.abort();
    setMessages(initialMessages);
    setSources([]);
    setError(null);
    setIsLoading(false);
  }, [initialMessages]);

  return {
    messages,
    isLoading,
    sources,
    error,
    sendMessage,
    clearMessages,
  };
}
