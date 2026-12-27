import { loadEnvConfig } from "@next/env";
import { readFile, writeFile, mkdir, appendFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { parsePdfBuffer } from "../src/lib/pdf/parse";
import { chunkPdfPages } from "../src/lib/pdf/chunk";
import { buildSources, NO_EVIDENCE_ANSWER } from "../src/lib/ai/citations";
import { EXPANDED_RAG_SYSTEM_PROMPT, buildExpandedRagPrompt } from "../src/lib/ai/rag-prompt";
import { HYBRID_POLICY, keywordQuery } from "../src/lib/ai/hybrid-policy";
import { normalize, scoreCase, summarize, type EvalCase } from "../src/lib/eval/metrics";
import { createEvalDatabase, documentUuid, hybridCandidates } from "./lib/eval-database";
import type { DocumentChunk, RetrievalResult } from "../src/types";

function option(name: string, fallback: string) { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1] ?? fallback; }
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const percentile = (values: number[], p: number) => values.length ? [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] : null;
function errorCode(error: unknown): string {
  if (error instanceof Error && "status" in error && Number.isFinite(Number(error.status))) return "http_" + Number(error.status);
  if (error instanceof Error && ["APIConnectionTimeoutError", "APIConnectionError", "AbortError", "TimeoutError"].includes(error.name)) return error.name;
  if (error instanceof Error && ["model_empty_response", "model_truncated"].includes(error.message)) return error.message;
  return "request_or_validation_failed";
}
interface ApiCall { scope: string; kind: "embedding" | "generation" | "rerank"; model: string; input_tokens: number | null; output_tokens: number | null; latency_ms: number; error: string | null }

async function main() {
  const offline = process.argv.includes("--offline");
  const live = process.argv.includes("--live");
  if (offline === live) throw new Error("选择 --live 或 --offline");
  loadEnvConfig(path.resolve(option("--env-dir", ".")));
  const datasetPath = path.resolve(option("--dataset", "eval/heldout-dataset.json"));
  const bytes = await readFile(datasetPath);
  const dataset = JSON.parse(bytes.toString()) as { kind: string; documents: { id: string; title: string; file: string }[]; cases: EvalCase[] };
  const protocol = JSON.parse(await readFile("eval/hybrid-protocol.json", "utf8"));
  if (dataset.kind === "heldout-by-document-2026-11-23") {
    if (protocol.dataset_sha256 !== digest(bytes)) throw new Error("frozen_dataset_changed");
    for (const [file, sha256] of Object.entries(protocol.source_sha256))
      if (digest(await readFile(file)) !== sha256) throw new Error("frozen_implementation_changed");
    for (const doc of dataset.documents)
      if (digest(await readFile(path.resolve(path.dirname(datasetPath), doc.file))) !== protocol.pdf_sha256[path.basename(doc.file)]) throw new Error("frozen_pdf_changed");
  }
  const retrievalOnly = process.argv.includes("--retrieval-only");
  const output = path.resolve(option("--output", offline ? "eval/reports/latest-hybrid-offline.json" : "eval/reports/latest-hybrid.json"));
  await mkdir(path.dirname(output), { recursive: true });
  const ledger: ApiCall[] = [];
  await writeFile(output + ".calls.jsonl", "");
  async function log(call: ApiCall) { ledger.push(call); await appendFile(output + ".calls.jsonl", JSON.stringify(call) + "\n"); }
  const embed = live ? await import("../src/lib/ai/embed") : null;
  const llm = live ? await import("../src/lib/ai/llm-client") : null;
  const rerank = live ? await import("../src/lib/ai/rerank") : null;
  if (live && (embed!.EMBEDDING_MODEL !== protocol.embedding_model || llm!.LLM_MODEL !== protocol.generation_model || rerank!.RERANK_MODEL !== protocol.rerank_model)) throw new Error("frozen_model_changed");
  embed?.assertEmbeddingConfigured();
  if (!retrievalOnly) llm?.assertLlmConfigured();
  const documents = dataset.documents.map((doc, i) => ({ ...doc, uuid: documentUuid(i) }));
  const chunks: DocumentChunk[] = [];
  const files = [];
  for (const [i, doc] of documents.entries()) {
    const pdf = await readFile(path.resolve(path.dirname(datasetPath), doc.file));
    const parsed = await parsePdfBuffer(pdf);
    const split = await chunkPdfPages(parsed.pages);
    files.push({ id: doc.id, sha256: digest(pdf), pages: parsed.pageCount, chunks: split.length });
    for (const chunk of split) chunks.push({
      id: `44444444-4444-4444-${String(i + 1).padStart(4, "0")}-${String(chunk.index + 1).padStart(12, "0")}`,
      document_id: doc.uuid, chunk_index: chunk.index, content: chunk.content, content_hash: chunk.contentHash, created_at: "",
      metadata: { page: chunk.metadata.page, citation_version: 1, start_char: chunk.metadata.startChar, end_char: chunk.metadata.endChar,
        page_start_char: chunk.metadata.pageStartChar, page_end_char: chunk.metadata.pageEndChar },
    });
  }
  const caseIds = new Set<string>();
  for (const item of dataset.cases) {
    const doc = documents.find((doc) => doc.id === item.document_id);
    if (!doc || caseIds.has(item.id) || (item.answerable && (!item.evidence.length || !item.answer_patterns.length))) throw new Error("invalid_dataset");
    caseIds.add(item.id);
    for (const evidence of item.evidence) if (!chunks.some((chunk) => chunk.document_id === doc.uuid && chunk.metadata.page === evidence.page && normalize(chunk.content).includes(normalize(evidence.quote)))) throw new Error("invalid_annotation_" + item.id);
  }
  const embeddingStarted = performance.now();
  if (embed) {
    // Corpus caching only: every question embedding is measured live. No cache can hide query costs.
    const cacheKey = digest(JSON.stringify({ model: embed.EMBEDDING_MODEL, service: process.env.EMBEDDING_API_BASE_URL, contents: chunks.map((chunk) => chunk.content) }));
    const cacheDirectory = path.resolve(option("--cache-dir", "eval/.cache"));
    const cachePath = path.join(cacheDirectory, cacheKey + ".corpus.json");
    let corpusVectors: number[][] | null = null;
    try {
      const value = JSON.parse(await readFile(cachePath, "utf8"));
      if (value.length === chunks.length && value.every((v: number[]) => v.length === embed.EMBEDDING_DIMENSIONS && v.every(Number.isFinite))) corpusVectors = value;
    } catch { /* first ingestion */ }
    if (!corpusVectors) {
      corpusVectors = [];
      for (let i = 0; i < chunks.length; i += 10) {
        const start = performance.now();
        const result = await embed.embedTextsMeasured(chunks.slice(i, i + 10).map((chunk) => chunk.content));
        corpusVectors.push(...result.embeddings);
        await log({ scope: "corpus_ingestion", kind: "embedding", model: embed.EMBEDDING_MODEL, input_tokens: result.inputTokens, output_tokens: 0, latency_ms: performance.now() - start, error: null });
      }
      await mkdir(cacheDirectory, { recursive: true }); await writeFile(cachePath, JSON.stringify(corpusVectors));
    }
    chunks.forEach((chunk, i) => { chunk.embedding = corpusVectors![i]; });
  } else chunks.forEach((chunk, i) => { chunk.embedding = Array.from({ length: 1024 }, (_, j) => j === i % 1024 ? 1 : 0); });
  const ingestionMs = performance.now() - embeddingStarted;
  const db = await createEvalDatabase(documents, chunks);
  const variants = ["dense-baseline", "dense-wide", "hybrid", "hybrid-rerank"] as const;
  type Row = ReturnType<typeof scoreCase> & { variant: string; question: string; document_id: string; sources: ReturnType<typeof buildSources>; answer: string | null;
    expected_evidence: EvalCase["evidence"]; timings: { query_embedding_ms: number; retrieval_ms: number; rerank_ms: number; generation_ms: number; total_ms: number };
    context_characters: number; candidates: number; stage: string; finish_reason: string | null; usage: { input_tokens: number | null; output_tokens: number | null; rerank_tokens: number | null };
    candidate_evidence_recall: number | null; candidate_channels: { id: string; dense_rank?: number | null; lexical_rank?: number | null; fusion_score?: number }[] };
  const rows: Row[] = [];
  try {
    // Rotate variant order per question to reduce systematic time-of-run bias.
    for (const [index, item] of dataset.cases.entries()) {
      const documentId = documents.find((doc) => doc.id === item.document_id)!.uuid;
      let queryVector: number[] = Array(1024).fill(0); queryVector[index % 1024] = 1;
      const embedStart = performance.now();
      let embeddingError: string | null = null;
      if (embed) {
        try {
          const result = await embed.embedTextsMeasured([item.question]); queryVector = result.embeddings[0];
          await log({ scope: item.id, kind: "embedding", model: embed.EMBEDDING_MODEL, input_tokens: result.inputTokens, output_tokens: 0, latency_ms: performance.now() - embedStart, error: null });
        } catch (error) { embeddingError = errorCode(error); await log({ scope: item.id, kind: "embedding", model: embed.EMBEDDING_MODEL, input_tokens: null, output_tokens: null, latency_ms: performance.now() - embedStart, error: embeddingError }); }
      }
      const queryMs = performance.now() - embedStart;
      const order = [...variants.slice(index % variants.length), ...variants.slice(0, index % variants.length)];
      for (const variant of order) {
        const start = performance.now();
        let retrievalMs = 0, rerankMs = 0, generationMs = 0;
        const selected: RetrievalResult[] = [];
        let candidates: RetrievalResult[] = [];
        let answer: string | null = null, error: string | undefined, stage = "retrieval", finishReason: string | null = null;
        let inputTokens: number | null = null, outputTokens: number | null = null, rerankTokens: number | null = null;
        try {
          if (embeddingError) { stage = "query_embedding"; throw new Error(embeddingError); }
          const retrievalStart = performance.now();
          const hybrid = variant.startsWith("hybrid");
          candidates = await hybridCandidates(db, documentId, queryVector, hybrid ? keywordQuery(item.question) : "", HYBRID_POLICY.fusedCandidates);
          retrievalMs = performance.now() - retrievalStart;
          let ranked = candidates;
          if (variant === "hybrid-rerank" && rerank) {
            stage = "rerank";
            const time = performance.now();
            try {
              const result = await rerank.rerankCandidates(item.question, candidates);
              ranked = result.results.filter((row) => row.rerank_score! >= HYBRID_POLICY.minRerankScore);
              rerankTokens = result.billedTokens;
              rerankMs = performance.now() - time;
              await log({ scope: item.id + ":" + variant, kind: "rerank", model: result.model, input_tokens: result.inputTokens, output_tokens: 0, latency_ms: rerankMs, error: null });
            } catch (failure) {
              rerankMs = performance.now() - time;
              await log({ scope: item.id + ":" + variant, kind: "rerank", model: rerank.RERANK_MODEL, input_tokens: null, output_tokens: null, latency_ms: rerankMs, error: errorCode(failure) }); throw failure;
            }
          }
          if (variant === "dense-baseline") ranked = ranked.filter((row) => row.similarity >= 0.6);
          let characters = 0;
          for (const result of ranked) {
            if (selected.length >= HYBRID_POLICY.finalCount) break;
            if (characters + result.chunk.content.length > HYBRID_POLICY.maxCharacters) continue;
            selected.push(result); characters += result.chunk.content.length;
          }
          if (live && !retrievalOnly) {
            stage = "generation";
            const sources = buildSources(selected);
            if (!sources.length) answer = NO_EVIDENCE_ANSWER;
            else {
              const generationStart = performance.now();
              try {
                const response = await llm!.llmClient.chat.completions.create({ model: llm!.LLM_MODEL, temperature: 0, max_tokens: 2000,
                  messages: [{ role: "system", content: EXPANDED_RAG_SYSTEM_PROMPT }, { role: "user", content: buildExpandedRagPrompt(item.question, sources) }] });
                answer = response.choices[0]?.message?.content ?? "";
                finishReason = response.choices[0]?.finish_reason ?? null;
                inputTokens = response.usage?.prompt_tokens ?? null; outputTokens = response.usage?.completion_tokens ?? null;
                if (!answer.trim()) throw new Error("model_empty_response");
                if (finishReason !== "stop") throw new Error("model_truncated");
                generationMs = performance.now() - generationStart;
                await log({ scope: item.id + ":" + variant, kind: "generation", model: llm!.LLM_MODEL, input_tokens: inputTokens, output_tokens: outputTokens, latency_ms: generationMs, error: null });
              } catch (failure) {
                generationMs = performance.now() - generationStart;
                await log({ scope: item.id + ":" + variant, kind: "generation", model: llm!.LLM_MODEL, input_tokens: inputTokens, output_tokens: outputTokens, latency_ms: generationMs, error: errorCode(failure) }); throw failure;
              }
            }
          }
        } catch (failure) { error = errorCode(failure); if (answer === null && live && !retrievalOnly) answer = ""; }
        const sources = buildSources(selected);
        const score = scoreCase(item, sources, answer, error);
        rows.push({ ...score, variant, question: item.question, document_id: item.document_id, expected_evidence: item.evidence,
          sources, answer, stage: error ? stage : "complete", finish_reason: finishReason,
          timings: { query_embedding_ms: queryMs, retrieval_ms: retrievalMs, rerank_ms: rerankMs, generation_ms: generationMs, total_ms: queryMs + performance.now() - start },
          context_characters: sources.reduce((sum, source) => sum + source.content.length, 0), candidates: candidates.length,
          candidate_evidence_recall: scoreCase(item, buildSources(candidates), null).recall_at_k,
          usage: { input_tokens: inputTokens, output_tokens: outputTokens, rerank_tokens: rerankTokens },
          candidate_channels: candidates.map((row) => ({ id: row.chunk.id, dense_rank: row.dense_rank, lexical_rank: row.lexical_rank, fusion_score: row.fusion_score })) });
        console.log(item.id, variant, "recall=" + score.recall_at_k, "pattern=" + score.answer_pattern_pass, error ?? "");
        // Checkpoint every completed row; failed calls are never silently retried or removed.
        await writeFile(output + ".checkpoint.json", JSON.stringify(rows, null, 2));
      }
    }
  } finally { await db.close(); }
  const summaries = variants.map((variant) => {
    const selected = rows.filter((row) => row.variant === variant);
    return { variant, ...summarize(selected, live && !retrievalOnly),
      mean_context_characters: selected.reduce((sum, row) => sum + row.context_characters, 0) / selected.length,
      timing: Object.fromEntries(["query_embedding_ms", "retrieval_ms", "rerank_ms", "generation_ms", "total_ms"].map((key) => {
        const values = selected.map((row) => row.timings[key as keyof Row["timings"]]);
        return [key, { p50: percentile(values, 0.5), p95: percentile(values, 0.95) }];
      })),
      generation_input_tokens: selected.reduce((sum, row) => sum + (row.usage.input_tokens ?? 0), 0),
      generation_output_tokens: selected.reduce((sum, row) => sum + (row.usage.output_tokens ?? 0), 0),
      rerank_tokens: selected.reduce((sum, row) => sum + (row.usage.rerank_tokens ?? 0), 0),
    };
  });
  const priceSnapshot = JSON.parse(await readFile("eval/provider-prices-2026-11-23.json", "utf8"));
  let missingUsage = 0;
  const ledgerCosts = ledger.map((call) => {
    const price = priceSnapshot.models.find((model: { model: string }) => model.model === call.model);
    if (!price || call.input_tokens === null || call.output_tokens === null) { missingUsage++; return null; }
    const rate = (specification: string) => Number(price.pricing.find((p: { specification: string }) => p.specification === specification)?.price ?? price.price);
    return (call.input_tokens * rate("prompt") + call.output_tokens * rate("completion")) / 1_000_000;
  });
  const report = {
    generated_at: new Date().toISOString(), mode: offline ? "offline-plumbing-only" : retrievalOnly ? "live-retrieval-only" : "live-heldout",
    dataset_kind: dataset.kind, dataset_sha256: digest(bytes), files,
    protocol_sha256: digest(await readFile("eval/hybrid-protocol.json")),
    policy: HYBRID_POLICY, embedding_model: embed?.EMBEDDING_MODEL ?? "orthogonal-test-double", llm_model: llm?.LLM_MODEL ?? null,
    rerank_model: rerank?.RERANK_MODEL ?? null, ingestion_ms: ingestionMs,
    prompt_sha256: digest(EXPANDED_RAG_SYSTEM_PROMPT + buildExpandedRagPrompt.toString()),
    summaries, rows, actual_calls: ledger,
    cost: { currency: "CNY", known_list_price_estimate: ledgerCosts.reduce<number>((sum, cost) => sum + (cost ?? 0), 0), unknown_usage_or_price_calls: missingUsage,
      price_snapshot: priceSnapshot, note: "Published list-price estimate, not a billing receipt. Failed calls with unknown usage remain unpriced. Query embedding is physically shared once per question, ingestion separately logged. Reranker trial/probe calls excluded. Infrastructure and network costs excluded." },
    scope: "Real SQL 001-004 in local PGlite/pgvector with authenticated RLS. Exact per-paper vector search and PostgreSQL FTS, real API embedding/rerank/generation. Latency includes measured query embedding + local SQL + network rerank + full nonstream answer; excludes document ingestion, browser, hosted DB RTT and production concurrency. Shared query embedding charged once, assigned equally to each variant's per-query timing. One observation per question/variant, nearest-rank sample p95, not production SLA.",
    independence: "Documents are separate from development Lost-in-the-Middle/synthetic set; annotations and parameters frozen before test output inspection. Known papers may be in model pretraining, so this is pipeline-level held-out validation, not model-training independence.",
  };
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  const pct = (n: number | null) => n === null ? "N/A" : (n * 100).toFixed(1) + "%";
  const md = ["# Hybrid retrieval held-out experiment", "", report.scope, "", report.independence, "",
    "| Variant | Evidence recall | MRR | Strict pattern pass | Refusal | Citation evidence precision | Errors | Total p50 ms | Rerank p50 ms |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...summaries.map((s) => `| ${s.variant} | ${pct(s.recall_at_k)} | ${s.mrr?.toFixed(3)} | ${pct(s.answer_pattern_accuracy)} | ${pct(s.refusal_accuracy)} | ${pct(s.citation_evidence_precision)} | ${s.errors} | ${s.timing.total_ms.p50?.toFixed(0)} | ${s.timing.rerank_ms.p50?.toFixed(0)} |`), "",
    `Published list-price estimate of known actual calls: CNY ${report.cost.known_list_price_estimate}; calls with unknown usage/price: ${missingUsage}.`, "",
    "All raw answers, evidence, usage and errors are retained in JSON. No human correctness claim is implied by pattern scores.", ""].join("\n");
  await writeFile(output.replace(/\.json$/, "") + ".md", md);
  console.log("Report:", output);
  if (rows.some((row) => row.error)) process.exitCode = 1;
}
main().catch((error: unknown) => { console.error("Hybrid evaluation stopped:", error instanceof Error && error.message.startsWith("invalid_annotation_") ? error.message : "configuration/database/network failure (credentials omitted)"); process.exitCode = 1; });
