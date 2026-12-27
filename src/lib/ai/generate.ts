import { assertLlmConfigured, llmClient, LLM_MODEL } from "./llm-client";
import { retrieveRelevantChunks, DEFAULT_SIMILARITY_THRESHOLD } from "./retrieve";
import { buildSources, checkCitations, NO_EVIDENCE_ANSWER } from "./citations";
import { RAG_SYSTEM_PROMPT, buildRagPrompt } from "./rag-prompt";
import type { CitationCheck, SourceReference } from "@/types";

export interface GenerateOptions {
  paperId: string;
  question: string;
  history?: { role: "user" | "assistant"; content: string }[];
  topK?: number;
  similarityThreshold?: number;
}
export interface GenerateResult {
  answer: string;
  sources: SourceReference[];
  citation_check: CitationCheck;
}

export async function generateRagAnswer(options: GenerateOptions): Promise<GenerateResult> {
  const results = await retrieveRelevantChunks(options.question, {
    documentId: options.paperId, limit: options.topK ?? 5,
    similarityThreshold: options.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD,
  });
  const sources = buildSources(results);
  if (!sources.length) return { answer: NO_EVIDENCE_ANSWER, sources, citation_check: checkCitations(NO_EVIDENCE_ANSWER, sources) };
  assertLlmConfigured();
  const response = await llmClient.chat.completions.create({
    model: LLM_MODEL,
    messages: [
      { role: "system", content: RAG_SYSTEM_PROMPT },
      ...(options.history ?? []),
      { role: "user", content: buildRagPrompt(options.question, sources) },
    ],
    temperature: 0, max_tokens: 2000,
  });
  const answer = response.choices[0]?.message?.content || "无法生成回答。";
  return { answer, sources, citation_check: checkCitations(answer, sources) };
}

export { RAG_SYSTEM_PROMPT };
