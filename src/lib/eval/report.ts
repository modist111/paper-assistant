import type { summarize } from "./metrics";

export function renderReportMarkdown(report: {
  mode: string; limitations: string; scope: string; dataset_sha256: string; embedding_model: string; llm_model: string | null;
  results: { config: { name: string }; summary: ReturnType<typeof summarize> }[];
}): string {
  return [`# RAG evaluation (${report.mode})`, "", report.limitations, "", report.scope, "",
    "| Configuration | Recall@K | MRR | Answer pattern | Refusal | Citation IDs | Gold evidence precision |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...report.results.map(({ config, summary: s }) => `| ${config.name} | ${s.recall_at_k?.toFixed(3)} | ${s.mrr?.toFixed(3)} | ${s.answer_pattern_accuracy?.toFixed(3) ?? "N/A"} | ${s.refusal_accuracy?.toFixed(3) ?? "N/A"} | ${s.citation_id_validity?.toFixed(3) ?? "N/A"} | ${s.citation_evidence_precision?.toFixed(3) ?? "N/A"} |`), "",
    "## Failure attribution",
    ...report.results.map(({ config, summary: s }) => `- **${config.name}**: ${Object.entries(s.failure_counts ?? {}).map(([category, count]) => `${category}=${count}`).join(", ")}`), "",
    `Dataset SHA-256: ${report.dataset_sha256}`, `Embedding: ${report.embedding_model}; LLM: ${report.llm_model ?? "not called"}`, "",
    "Review JSON rows for wrong answers, missed evidence, false refusals and invalid references before claiming quality gains.", ""].join("\n");
}
