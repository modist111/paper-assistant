import { z } from "zod";
import type { RetrievalResult } from "@/types";

export const RERANK_MODEL = process.env.RERANK_MODEL || "BAAI/bge-reranker-v2-m3";
const responseSchema = z.object({
  results: z.array(z.object({ index: z.number().int().nonnegative(), relevance_score: z.number().finite().min(0).max(1) })),
  meta: z.object({ tokens: z.object({ input_tokens: z.number().nonnegative().optional() }).optional(),
    billed_units: z.object({ input_tokens: z.number().nonnegative().optional() }).optional() }).optional(),
});
export interface RerankOutput { results: RetrievalResult[]; inputTokens: number | null; billedTokens: number | null; model: string; latencyMs: number }
export async function rerankCandidates(query: string, candidates: RetrievalResult[], signal?: AbortSignal): Promise<RerankOutput> {
  if (!candidates.length) return { results: [], inputTokens: 0, billedTokens: 0, model: RERANK_MODEL, latencyMs: 0 };
  if (candidates.length > 50) throw new Error("重排序候选过多");
  const key = process.env.RERANK_API_KEY || process.env.EMBEDDING_API_KEY;
  if (!key || /^sk-your-/i.test(key)) throw new Error("RERANK_API_KEY 未配置");
  const base = (process.env.RERANK_API_BASE_URL || process.env.EMBEDDING_API_BASE_URL || "https://api.siliconflow.cn/v1").replace(/\/$/, "");
  const started = performance.now();
  const response = await fetch(base + "/rerank", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: RERANK_MODEL, query, documents: candidates.map(({ chunk }) => chunk.content), top_n: candidates.length, return_documents: false }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
  });
  if (!response.ok) { const error = new Error("重排序服务请求失败") as Error & { status: number }; error.status = response.status; throw error; }
  const data = responseSchema.parse(await response.json());
  const seen = new Set<number>();
  if (data.results.length !== candidates.length) throw new Error("重排序返回数量不完整");
  for (const result of data.results) {
    if (result.index >= candidates.length || seen.has(result.index)) throw new Error("重排序返回无效索引");
    seen.add(result.index);
  }
  return {
    results: data.results.map((result) => ({ ...candidates[result.index], rerank_score: result.relevance_score }))
      .sort((a, b) => b.rerank_score! - a.rerank_score! || a.chunk.chunk_index - b.chunk.chunk_index),
    inputTokens: data.meta?.tokens?.input_tokens ?? null, billedTokens: data.meta?.billed_units?.input_tokens ?? null,
    model: RERANK_MODEL, latencyMs: performance.now() - started,
  };
}
