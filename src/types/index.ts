// ============================================================
// 共享 TypeScript 类型定义
// ============================================================

/** 论文处理状态 */
export type PaperStatus = "processing" | "ready" | "error";

/** 论文文档 */
export interface Paper {
  id: string;
  user_id?: string;
  title: string;
  filename: string;
  storage_path: string;
  page_count: number | null;
  file_size: number | null;
  status: PaperStatus;
  error_message?: string | null;
  retry_available?: boolean;
  created_at: string;
  updated_at: string;
}

/** 文档文本块（含向量嵌入） */
export interface DocumentChunk {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  content_hash: string;
  embedding?: number[];
  metadata: ChunkMetadata;
  created_at: string;
}

/** 文本块元信息 */
export interface ChunkMetadata {
  page?: number;
  section?: string;
  start_char?: number;
  end_char?: number;
  embedding_model?: string;
  page_start_char?: number;
  page_end_char?: number;
  citation_version?: number;
}

/** RAG 检索结果 */
export interface RetrievalResult {
  chunk: DocumentChunk;
  similarity: number;
  retrieval_origin?: "dense" | "neighbor" | "hybrid";
  dense_rank?: number | null;
  lexical_rank?: number | null;
  fusion_score?: number;
  rerank_score?: number;
}

/** 聊天消息 */
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: SourceReference[];
  created_at?: string;
  citation_check?: CitationCheck;
}

/** 来源引用 */
export interface SourceReference {
  citation_id: string;
  chunk_id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  page?: number;
  similarity: number;
  /** 通过所有者验证后跳转到短期签名 PDF；不保存签名 URL。 */
  url?: string;
  location_verified: boolean;
  retrieval_origin?: "dense" | "neighbor" | "hybrid";
  rerank_score?: number;
}

export interface CitationCheck {
  status: "valid" | "missing" | "invalid" | "not_applicable";
  cited_ids: string[];
  invalid_ids: string[];
}

/** 上传响应 */
export interface UploadResponse {
  success: boolean;
  paperId?: string;
  error?: string;
}

/** 聊天请求 */
export interface ChatRequest {
  paperId: string;
  question: string;
  history?: { role: "user" | "assistant"; content: string }[];
}

/** API 错误响应 */
export interface ApiError {
  error: string;
  details?: string;
}
