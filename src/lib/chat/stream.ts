import type { CitationCheck, SourceReference } from "@/types";

export type ChatEvent =
  | { type: "sources"; sources: SourceReference[] }
  | { type: "chunk"; content: string }
  | { type: "done"; citation_check: CitationCheck }
  | { type: "error"; message: string };

export function encodeChatEvent(event: ChatEvent): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

/** Handles arbitrary byte boundaries, UTF-8 characters, LF/CRLF and multiline data. */
export async function* readChatEvents(stream: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, "")).join("\n");
        if (!data) continue;
        let event: ChatEvent;
        try { event = JSON.parse(data); } catch { throw new Error("回答事件格式错误"); }
        if (!["sources", "chunk", "done", "error"].includes(event.type)) throw new Error("未知回答事件");
        yield event;
        if (event.type === "done" || event.type === "error") return;
      }
      if (done) break;
    }
    throw new Error("回答流意外中断，请重试");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
