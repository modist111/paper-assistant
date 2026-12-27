import type { CitationCheck, RetrievalResult, SourceReference } from "@/types";

export const NO_EVIDENCE_ANSWER = "根据提供的论文片段，无法回答此问题。";

const citationPattern = /\[(S\d[^\]\n]*)\]/g;
function splitIds(group: string): string[] {
  return group.split(/[,，、;\s]+/).filter(Boolean);
}

export function linkCitations(answer: string, sources: SourceReference[], prefix: string): string {
  const allowed = new Set(sources.map((source) => source.citation_id));
  return answer.replace(/\[(S\d[^\]\n]*)\](?:\([^\n)]*\))?/g, (_original, group: string) => splitIds(group)
    .map((id) => allowed.has(id) ? `[${id}](#${prefix}-${id})` : `[${id}]`).join(" "));
}

export function buildSources(results: RetrievalResult[]): SourceReference[] {
  return results.map(({ chunk, similarity }, index) => {
    const page = chunk.metadata.page;
    const located = chunk.metadata.citation_version === 1 && Number.isInteger(page) && page! > 0;
    return {
      citation_id: `S${index + 1}`, chunk_id: chunk.id, document_id: chunk.document_id,
      chunk_index: chunk.chunk_index, content: chunk.content, similarity,
      page: located ? page : undefined, location_verified: located,
      retrieval_origin: results[index].retrieval_origin,
      rerank_score: results[index].rerank_score,
      url: located ? `/api/papers/${encodeURIComponent(chunk.document_id)}/file?page=${page}` : undefined,
    };
  });
}

/** Checks identifier membership only; this does not prove semantic entailment. */
export function checkCitations(answer: string, sources: SourceReference[]): CitationCheck {
  const cited = [...answer.matchAll(citationPattern)].flatMap((match) => splitIds(match[1]));
  const ids = [...new Set(cited)];
  const allowed = new Set(sources.map((source) => source.citation_id));
  const invalid = ids.filter((id) => !allowed.has(id));
  const refused = isRefusal(answer);
  const status = invalid.length ? "invalid" : ids.length ? "valid" : refused ? "not_applicable" : "missing";
  return { status, cited_ids: ids, invalid_ids: invalid };
}

/** Explicit heuristic used by the evaluation report, not an LLM truth judge. */
export function isRefusal(answer: string): boolean {
  return /无法回答|没有找到|未找到|信息不足|未提供|未提及|未说明|无法确定|不足以|not (?:provided|specified|mentioned)|cannot (?:answer|determine)|insufficient/i.test(answer);
}
