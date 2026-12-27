import { embedText, EMBEDDING_MODEL } from "./embed";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_EVIDENCE_POLICY, neighborIndices, selectEvidence } from "./evidence-policy";
import { cosineSimilarity } from "./vector";
import { RAG_PROFILE } from "./rag-profile";
import { HYBRID_POLICY, keywordQuery } from "./hybrid-policy";
import { rerankCandidates } from "./rerank";
import type { ChunkMetadata, RetrievalResult } from "@/types";

export interface RetrieveOptions {
  documentId?: string;
  /** Dense seed count; page-local neighbors may add at most four original chunks. */
  limit?: number;
  similarityThreshold?: number;
  expandContext?: boolean;
}
export const DEFAULT_SIMILARITY_THRESHOLD = EMBEDDING_MODEL === "BAAI/bge-m3" ? (RAG_PROFILE === "expanded" ? 0.4 : 0.6) : 0.7;
interface ChunkRow {
  id: string; document_id: string; chunk_index: number; content: string;
  metadata: Record<string, unknown>; similarity?: number; embedding?: string | number[];
}
function mapRow(row: ChunkRow, similarity: number): RetrievalResult {
  return { chunk: {
    id: row.id, document_id: row.document_id, chunk_index: row.chunk_index, content: row.content,
    content_hash: "", metadata: (row.metadata ?? {}) as ChunkMetadata, created_at: "",
  }, similarity };
}

export async function retrieveRelevantChunks(query: string, options: RetrieveOptions = {}): Promise<RetrievalResult[]> {
  const { documentId, limit = 5, similarityThreshold = DEFAULT_SIMILARITY_THRESHOLD, expandContext = RAG_PROFILE === "expanded" } = options;
  if (!documentId) throw new Error("检索必须指定论文 ID");
  if (!Number.isInteger(limit) || limit < 1 || limit > 20 || !Number.isFinite(similarityThreshold) || similarityThreshold < -1 || similarityThreshold > 1) throw new Error("无效的检索配置");
  const supabase = await createClient();
  const { data: userData, error: authError } = await supabase.auth.getUser();
  if (authError || !userData.user) throw new Error("请先登录");
  const { data: paper, error: paperError } = await supabase.from("documents")
    .select("id,status").eq("id", documentId).eq("user_id", userData.user.id).maybeSingle();
  if (paperError || !paper) throw new Error("论文不存在");
  if (paper.status !== "ready") throw new Error("论文还未完成索引");
  const queryEmbedding = await embedText(query);
  if (RAG_PROFILE === "hybrid" || RAG_PROFILE === "hybrid-rerank") {
    const { data: candidates, error: candidateError } = await supabase.rpc("search_hybrid_candidates", {
      query_embedding: queryEmbedding, match_document_id: documentId, keyword_query: keywordQuery(query),
      dense_count: HYBRID_POLICY.denseCandidates, lexical_count: HYBRID_POLICY.lexicalCandidates, result_count: HYBRID_POLICY.fusedCandidates,
    });
    if (candidateError) throw new Error("混合检索失败，请确认已执行 004 迁移");
    let ranked = ((candidates ?? []) as (ChunkRow & { dense_rank: number | null; lexical_rank: number | null; fusion_score: number })[])
      .filter((row) => row.document_id === documentId).map((row) => ({ ...mapRow(row, row.similarity!),
        retrieval_origin: "hybrid" as const, dense_rank: row.dense_rank, lexical_rank: row.lexical_rank, fusion_score: row.fusion_score }));
    if (RAG_PROFILE === "hybrid-rerank") ranked = (await rerankCandidates(query, ranked)).results
      .filter((result) => result.rerank_score! >= HYBRID_POLICY.minRerankScore) as typeof ranked;
    let characters = 0;
    return ranked.filter((result) => { if (characters + result.chunk.content.length > HYBRID_POLICY.maxCharacters) return false; characters += result.chunk.content.length; return true; }).slice(0, limit);
  }
  const { data, error } = await supabase.rpc("search_document_chunks", {
    query_embedding: queryEmbedding, match_document_id: documentId,
    match_count: limit, similarity_threshold: similarityThreshold,
  });
  if (error) throw new Error("向量搜索失败");
  const seeds = ((data ?? []) as ChunkRow[]).filter((row) => row.document_id === documentId)
    .map((row) => mapRow(row, row.similarity!));
  const policy = { ...DEFAULT_EVIDENCE_POLICY, neighborSeeds: expandContext ? DEFAULT_EVIDENCE_POLICY.neighborSeeds : 0 };
  const indices = neighborIndices(seeds, policy.neighborSeeds);
  if (!indices.length) return selectEvidence(documentId, seeds, [], policy);
  // User-session query plus an explicit document filter: never fetch neighbors with service role.
  const { data: rows, error: neighborError } = await supabase.from("document_chunks")
    .select("id,document_id,chunk_index,content,metadata,embedding").eq("document_id", documentId).in("chunk_index", indices);
  if (neighborError) throw new Error("读取相邻原文失败");
  const neighbors = ((rows ?? []) as ChunkRow[]).map((row) => {
    const vector = typeof row.embedding === "string" ? JSON.parse(row.embedding) : row.embedding;
    if (!Array.isArray(vector)) throw new Error("相邻文本块缺少有效向量");
    return mapRow(row, cosineSimilarity(queryEmbedding, vector));
  });
  return selectEvidence(documentId, seeds, neighbors, policy);
}
