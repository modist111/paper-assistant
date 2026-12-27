import { checkCitations, isRefusal } from "../ai/citations";
import type { SourceReference } from "@/types";

export interface Evidence { page: number; quote: string }
export interface EvalCase {
  id: string; document_id: string; question: string; answerable: boolean;
  evidence: Evidence[]; answer_patterns: string[];
}
export const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
export function evidenceHit(evidence: Evidence, source: SourceReference): boolean {
  return source.location_verified && source.page === evidence.page && normalize(source.content).includes(normalize(evidence.quote));
}
export function scoreCase(item: EvalCase, sources: SourceReference[], answer: string | null, error?: string) {
  const hits = item.evidence.map((evidence) => sources.some((source) => evidenceHit(evidence, source)));
  const firstRelevant = sources.findIndex((source) => item.evidence.some((evidence) => evidenceHit(evidence, source)));
  const citation = answer === null ? null : checkCitations(answer, sources);
  const citedSources = sources.filter((source) => citation?.cited_ids.includes(source.citation_id));
  const citedHits = item.evidence.filter((evidence) => citedSources.some((source) => evidenceHit(evidence, source))).length;
  const validCitations = citation?.cited_ids.filter((id) => sources.some((source) => source.citation_id === id)).length ?? 0;
  const relevantCitations = citedSources.filter((source) => item.evidence.some((evidence) => evidenceHit(evidence, source))).length;
  const refused = answer === null ? null : isRefusal(answer);
  const patternMatches = answer === null || !item.answerable ? null : item.answer_patterns.every((pattern) => new RegExp(pattern, "i").test(answer));
  return {
    id: item.id, answerable: item.answerable,
    recall_at_k: item.answerable ? hits.filter(Boolean).length / item.evidence.length : null,
    reciprocal_rank: item.answerable ? (firstRelevant < 0 ? 0 : 1 / (firstRelevant + 1)) : null,
    answer_pattern_pass: answer !== null && item.answerable
      ? !error && !refused && patternMatches : null,
    answer_pattern_match: answer !== null && item.answerable ? !error && patternMatches : null,
    mixed_answer_refusal: answer !== null && item.answerable ? Boolean(refused && patternMatches) : null,
    refused, citation_check: citation,
    citation_id_count: citation?.cited_ids.length ?? 0, valid_citation_count: validCitations,
    relevant_citation_count: relevantCitations,
    cited_evidence_recall: item.answerable && answer !== null ? citedHits / item.evidence.length : null,
    error: error ?? null,
  };
}
type Score = ReturnType<typeof scoreCase> & { failure_category?: FailureCategory };
export type FailureCategory = "pass" | "retrieval_miss" | "retrieval_partial" | "evidence_underuse" | "answer_generation" | "refusal_miss" | "citation_format" | "model_error" | "not_evaluated";
export interface GoldDiagnostic { matches: { chunk_id: string; passes_threshold: boolean; selected_as_seed: boolean; selected_in_context: boolean }[] }
export function attributeFailure(item: EvalCase, score: Score, diagnostics: GoldDiagnostic[], answer: string | null): FailureCategory {
  if (score.error) return "model_error";
  if (answer === null) return "not_evaluated";
  if (!item.answerable) return score.refused ? "pass" : "refusal_miss";
  const matched = diagnostics.map((diagnostic) => diagnostic.matches.some((match) => match.selected_in_context));
  const recall = matched.length ? matched.filter(Boolean).length / matched.length : score.recall_at_k;
  if (recall === 0) return "retrieval_miss";
  if (recall !== null && recall < 1) return "retrieval_partial";
  if (score.citation_check?.status === "invalid" || score.citation_check?.status === "missing") return "citation_format";
  if (score.answer_pattern_pass) return "pass";
  if (score.refused) return "evidence_underuse";
  return answer?.trim() ? "answer_generation" : "model_error";
}
const ratio = (numerator: number, denominator: number) => denominator ? numerator / denominator : null;
const mean = (values: number[]) => ratio(values.reduce((a, b) => a + b, 0), values.length);
export function summarize(scores: Score[], generation: boolean) {
  const answerable = scores.filter((score) => score.answerable);
  const unanswerable = scores.filter((score) => !score.answerable);
  return {
    cases: scores.length, answerable: answerable.length, unanswerable: unanswerable.length,
    errors: scores.filter((score) => score.error).length,
    recall_at_k: mean(answerable.map((score) => score.recall_at_k!)),
    mrr: mean(answerable.map((score) => score.reciprocal_rank!)),
    answer_pattern_accuracy: generation ? ratio(answerable.filter((score) => score.answer_pattern_pass).length, answerable.length) : null,
    refusal_accuracy: generation ? ratio(unanswerable.filter((score) => score.refused && !score.error).length, unanswerable.length) : null,
    false_refusal_rate: generation ? ratio(answerable.filter((score) => score.refused).length, answerable.length) : null,
    // Retain the old heuristic field for comparisons; mixed answers are explicitly reported too.
    refusal_language_rate: generation ? ratio(answerable.filter((score) => score.refused).length, answerable.length) : null,
    answer_pattern_match_rate: generation ? ratio(answerable.filter((score) => score.answer_pattern_match).length, answerable.length) : null,
    mixed_answer_refusal_count: generation ? answerable.filter((score) => score.mixed_answer_refusal).length : null,
    citation_id_validity: generation ? ratio(scores.reduce((n, score) => n + score.valid_citation_count, 0), scores.reduce((n, score) => n + score.citation_id_count, 0)) : null,
    citation_evidence_precision: generation ? ratio(scores.reduce((n, score) => n + score.relevant_citation_count, 0), scores.reduce((n, score) => n + score.citation_id_count, 0)) : null,
    cited_evidence_recall: generation ? mean(answerable.map((score) => score.cited_evidence_recall ?? 0)) : null,
    answered_without_citation: generation ? scores.filter((score) => score.citation_check?.status === "missing").length : null,
    failure_counts: Object.fromEntries([...new Set(scores.map((score) => score.failure_category).filter((category) => category !== undefined))].map((category) => [category, scores.filter((score) => score.failure_category === category).length])),
  };
}

export { cosineSimilarity } from "../ai/vector";
