import { NextRequest } from "next/server";
import { assertLlmConfigured, llmClient, LLM_MODEL } from "@/lib/ai/llm-client";
import { retrieveRelevantChunks } from "@/lib/ai/retrieve";
import { RAG_SYSTEM_PROMPT, buildRagPrompt } from "@/lib/ai/rag-prompt";
import { buildSources, checkCitations, NO_EVIDENCE_ANSWER } from "@/lib/ai/citations";
import { encodeChatEvent } from "@/lib/chat/stream";
import { getAuthenticatedUser } from "@/lib/auth/user";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { z } from "zod";

const chatSchema = z.object({
  paperId: z.string().uuid(), question: z.string().trim().min(1).max(4000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) })).max(10).default([]),
});

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return Response.json({ error: "请先登录" }, { status: 401 });
    const body = chatSchema.safeParse(await request.json());
    if (!body.success) return Response.json({ error: "提问格式不正确" }, { status: 400 });
    const { paperId, question, history } = body.data;
    const { data: paper, error } = await supabaseAdmin.from("documents")
      .select("id,status").eq("id", paperId).eq("user_id", user.id).maybeSingle();
    if (error) return Response.json({ error: "读取论文失败" }, { status: 500 });
    if (!paper) return Response.json({ error: "论文不存在" }, { status: 404 });
    if (paper.status !== "ready") return Response.json({ error: "论文还未完成索引" }, { status: 409 });

    const results = await retrieveRelevantChunks(question, { documentId: paperId, limit: 5 });
    const sources = buildSources(results);
    const upstream = new AbortController();
    const abort = () => upstream.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) upstream.abort();
    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        let answer = "";
        try {
          controller.enqueue(encodeChatEvent({ type: "sources", sources }));
          if (!sources.length) {
            answer = NO_EVIDENCE_ANSWER;
            controller.enqueue(encodeChatEvent({ type: "chunk", content: answer }));
          } else {
            assertLlmConfigured();
            const response = await llmClient.chat.completions.create({
              model: LLM_MODEL,
              messages: [{ role: "system", content: RAG_SYSTEM_PROMPT }, ...history,
                { role: "user", content: buildRagPrompt(question, sources) }],
              temperature: 0, max_tokens: 2000, stream: true,
            }, { signal: upstream.signal });
            for await (const chunk of response) {
              const content = chunk.choices[0]?.delta?.content;
              if (content) {
                answer += content;
                controller.enqueue(encodeChatEvent({ type: "chunk", content }));
              }
            }
          }
          if (!answer.trim()) throw new Error("模型未返回回答，请重试");
          controller.enqueue(encodeChatEvent({ type: "done", citation_check: checkCitations(answer, sources) }));
          controller.close();
        } catch {
          if (!upstream.signal.aborted) {
            controller.enqueue(encodeChatEvent({ type: "error", message: "回答生成失败，请稍后重试或检查模型服务配置" }));
            controller.close();
          }
        } finally {
          request.signal.removeEventListener("abort", abort);
        }
      },
      cancel() { upstream.abort(); request.signal.removeEventListener("abort", abort); },
    });
    return new Response(readable, { headers: {
      "Content-Type": "text/event-stream", "Cache-Control": "private, no-store",
      "X-Accel-Buffering": "no",
    } });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "无效的 JSON 请求" }, { status: 400 });
    console.error("[POST /api/chat] 请求处理失败");
    return Response.json({ error: "问答请求失败，请稍后重试" }, { status: 500 });
  }
}
