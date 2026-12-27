import { loadEnvConfig } from "@next/env";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { parsePdfBuffer } from "../src/lib/pdf/parse";
import { chunkPdfPages } from "../src/lib/pdf/chunk";
import { buildSources, checkCitations, NO_EVIDENCE_ANSWER } from "../src/lib/ai/citations";
import { EXPANDED_RAG_SYSTEM_PROMPT as RAG_SYSTEM_PROMPT, buildExpandedRagPrompt as buildRagPrompt } from "../src/lib/ai/rag-prompt";
import { attributeFailure, cosineSimilarity, normalize, scoreCase, summarize, type EvalCase } from "../src/lib/eval/metrics";
import type { DocumentChunk, RetrievalResult } from "../src/types";
import { DEFAULT_EVIDENCE_POLICY, selectEvidence } from "../src/lib/ai/evidence-policy";
import { LEGACY_RAG_SYSTEM_PROMPT, buildLegacyRagPrompt } from "../src/lib/ai/rag-baseline";
import { renderReportMarkdown } from "../src/lib/eval/report";

function option(name: string, fallback: string) {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1] ?? fallback;
}
const live = process.argv.includes("--live");
const offline = process.argv.includes("--offline");
if (live === offline) throw new Error("请选择 --offline（不调用模型，仅验证流程）或 --live（调用已配置模型服务）");

async function main() {
  const datasetPath = path.resolve(option("--dataset", "eval/dataset.json"));
  const datasetBytes = await readFile(datasetPath);
  const dataset = JSON.parse(datasetBytes.toString()) as {
    version: number; kind: string; documents: { id: string; title: string; file: string }[]; cases: EvalCase[];
  };
  if (!dataset.documents.length || !dataset.cases.length) throw new Error("评测集不能为空");
  const ids = new Set<string>();
  for (const item of dataset.cases) {
    if (ids.has(item.id) || !dataset.documents.some((doc) => doc.id === item.document_id) ||
      (item.answerable && (!item.evidence.length || !item.answer_patterns.length)) || (!item.answerable && item.evidence.length)) throw new Error("评测标注无效: " + item.id);
    ids.add(item.id);
  }
  let embedding: typeof import("../src/lib/ai/embed") | undefined;
  let llm: typeof import("../src/lib/ai/llm-client") | undefined;
  if (live) {
    loadEnvConfig(path.resolve(option("--env-dir", ".")));
    embedding = await import("../src/lib/ai/embed");
    llm = await import("../src/lib/ai/llm-client");
    embedding.assertEmbeddingConfigured(); llm.assertLlmConfigured();
  }
  const suite = option("--suite", "regression");
  if (!["regression", "ablation"].includes(suite)) throw new Error("无效的评测 suite");
  const baselineThreshold = live ? (embedding!.EMBEDDING_MODEL === "BAAI/bge-m3" ? 0.6 : 0.7) : 0.05;
  const lowerThreshold = live ? (embedding!.EMBEDDING_MODEL === "BAAI/bge-m3" ? 0.4 : 0.7) : 0.01;
  const baseline = { name: "baseline", k: 5, threshold: baselineThreshold, neighbors: false, prompt: "legacy" };
  const optimized = { name: "optimized", k: 5, threshold: lowerThreshold, neighbors: true, prompt: "current" };
  const configs = suite === "ablation" ? [baseline,
    { ...baseline, name: "threshold-only", threshold: lowerThreshold },
    { ...baseline, name: "context-only", neighbors: true },
    { ...baseline, name: "prompt-only", prompt: "current" }, optimized,
  ] : [baseline, optimized];
  const chunks: DocumentChunk[] = [];
  const files: { id: string; sha256: string; pages: number; chunks: number }[] = [];
  for (const doc of dataset.documents) {
    const bytes = await readFile(path.resolve(path.dirname(datasetPath), doc.file));
    const parsed = await parsePdfBuffer(bytes);
    const split = await chunkPdfPages(parsed.pages);
    files.push({ id: doc.id, sha256: createHash("sha256").update(bytes).digest("hex"), pages: parsed.pageCount, chunks: split.length });
    for (const chunk of split) chunks.push({
      id: `${doc.id}-${chunk.index}`, document_id: doc.id, chunk_index: chunk.index,
      content: chunk.content, content_hash: chunk.contentHash, created_at: "",
      metadata: { page: chunk.metadata.page, citation_version: 1, page_start_char: chunk.metadata.pageStartChar, page_end_char: chunk.metadata.pageEndChar },
    });
  }
  // Fail on stale annotations instead of counting impossible matches as model failures.
  for (const item of dataset.cases) for (const evidence of item.evidence) {
    if (!chunks.some((chunk) => chunk.document_id === item.document_id && chunk.metadata.page === evidence.page && normalize(chunk.content).includes(normalize(evidence.quote))))
      throw new Error("标注引文不在对应页的文本块内: " + item.id);
  }
  const inputs = [...chunks.map((chunk) => chunk.content), ...dataset.cases.map((item) => item.question)];
  const vectors: number[][] = [];
  const embeddingStarted = performance.now();
  let cacheHit = false;
  if (live) {
    const fingerprint = createHash("sha256").update(JSON.stringify({
      model: embedding!.EMBEDDING_MODEL, dimensions: embedding!.EMBEDDING_DIMENSIONS,
      service: process.env.EMBEDDING_API_BASE_URL ?? "https://api.siliconflow.cn/v1", inputs,
    })).digest("hex");
    const cacheDirectory = path.resolve(option("--cache-dir", "eval/.cache"));
    const cachePath = path.join(cacheDirectory, fingerprint + ".json");
    try {
      const cached = JSON.parse(await readFile(cachePath, "utf8")) as number[][];
      if (cached.length !== inputs.length || cached.some((vector) => vector.length !== embedding!.EMBEDDING_DIMENSIONS || vector.some((value) => !Number.isFinite(value)))) throw new Error("invalid cache");
      vectors.push(...cached); cacheHit = true;
    } catch {
      for (let i = 0; i < inputs.length; i += 10) vectors.push(...await embedding!.embedTexts(inputs.slice(i, i + 10)));
      await mkdir(cacheDirectory, { recursive: true });
      await writeFile(cachePath, JSON.stringify(vectors));
    }
  } else {
    // Deliberately lexical test double; never use gold evidence to fabricate retrieval or answers.
    const vocabulary = new Map<string, number>();
    const terms = inputs.map((text) => text.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]/g) ?? []);
    for (const input of terms) for (const term of input) if (!vocabulary.has(term)) vocabulary.set(term, vocabulary.size);
    for (const input of terms) {
      const vector = Array(vocabulary.size).fill(0) as number[];
      for (const term of input) vector[vocabulary.get(term)!]++;
      vectors.push(vector);
    }
  }
  const embeddingMs = performance.now() - embeddingStarted;
  const results = [];
  for (const config of configs) {
    const rows = [];
    const generation = live;
    const systemPrompt = config.prompt === "legacy" ? LEGACY_RAG_SYSTEM_PROMPT : RAG_SYSTEM_PROMPT;
    const promptBuilder = config.prompt === "legacy" ? buildLegacyRagPrompt : buildRagPrompt;
    const policy = { ...DEFAULT_EVIDENCE_POLICY, neighborSeeds: config.neighbors ? DEFAULT_EVIDENCE_POLICY.neighborSeeds : 0 };
    for (const [index, item] of dataset.cases.entries()) {
      const started = performance.now();
      const ranked: RetrievalResult[] = chunks.map((chunk, chunkIndex) => ({ chunk, similarity: cosineSimilarity(vectors[chunkIndex], vectors[chunks.length + index]) }))
        .filter((result) => result.chunk.document_id === item.document_id)
        .sort((a, b) => b.similarity - a.similarity || a.chunk.chunk_index - b.chunk.chunk_index);
      const seeds = ranked.filter((result) => result.similarity >= config.threshold).slice(0, config.k);
      const retrieval = selectEvidence(item.document_id, seeds, ranked, policy);
      const goldDiagnostics = item.evidence.map((evidence) => {
        const matches = ranked.map((result, rank) => ({ result, rank: rank + 1 })).filter(({ result }) =>
          result.chunk.metadata.page === evidence.page && normalize(result.chunk.content).includes(normalize(evidence.quote)));
        return { evidence, matches: matches.map(({ result, rank }) => ({
          chunk_id: result.chunk.id, similarity: result.similarity, rank,
          passes_threshold: result.similarity >= config.threshold,
          selected_as_seed: seeds.some((seed) => seed.chunk.id === result.chunk.id),
          selected_in_context: retrieval.some((selected) => selected.chunk.id === result.chunk.id),
        })) };
      });
      const sources = buildSources(retrieval);
      let answer: string | null = null;
      let error: string | undefined;
      if (generation) {
        try {
          if (!sources.length) answer = NO_EVIDENCE_ANSWER;
          else {
            const response = await llm!.llmClient.chat.completions.create({
              model: llm!.LLM_MODEL, temperature: 0, max_tokens: 2000,
              messages: [{ role: "system", content: systemPrompt }, { role: "user", content: promptBuilder(item.question, sources) }],
            });
            answer = response.choices[0]?.message?.content ?? "";
            if (!answer.trim()) throw new Error("empty model response");
          }
        } catch (failure) {
          // Preserve failures in the denominator; never print credentials or provider request objects.
          const status = failure instanceof Error && "status" in failure ? Number(failure.status) : NaN;
          const code = failure instanceof Error ? failure.name : "UnknownError";
          error = failure instanceof Error && failure.message === "empty model response" ? "model_empty_response" : Number.isFinite(status) ? `model_http_${status}` :
            ["APIConnectionTimeoutError", "APIConnectionError", "AbortError"].includes(code) ? code : "model_request_failed";
          answer = "";
        }
      }
      const score = scoreCase(item, sources, answer, error);
      const failureCategory = attributeFailure(item, score, goldDiagnostics, answer);
      rows.push({ ...score, failure_category: failureCategory, question: item.question, expected_evidence: item.evidence, expected_patterns: item.answer_patterns,
        sources, answer, seed_sources: buildSources(seeds), gold_diagnostics: goldDiagnostics,
        context_characters: sources.reduce((sum, source) => sum + source.content.length, 0),
        latency_ms: Math.round(performance.now() - started),
        citation_check: answer === null ? null : checkCitations(answer, sources) });
      console.log(`${config.name} ${item.id}: recall=${score.recall_at_k ?? "n/a"}${error ? ` ${error}` : ""}`);
    }
    const seedScores = rows.map((row, index) => ({ ...scoreCase(dataset.cases[index], row.seed_sources, null), failure_category: attributeFailure(dataset.cases[index], scoreCase(dataset.cases[index], row.seed_sources, null), row.gold_diagnostics, null) }));
    results.push({ config: { ...config, ...policy, max_tokens: 2000 }, generation,
      prompt_sha256: createHash("sha256").update(systemPrompt + promptBuilder.toString()).digest("hex"),
      summary: summarize(rows, generation), seed_summary: summarize(seedScores, false), rows });
  }
  const report = {
    generated_at: new Date().toISOString(), scoring_version: "strict-v2-plus-mixed-refusal-diagnostics", mode: live ? "live-model-api" : "offline-lexical-plumbing-only", dataset_kind: dataset.kind,
    dataset_sha256: createHash("sha256").update(datasetBytes).digest("hex"), files,
    embedding_model: embedding?.EMBEDDING_MODEL ?? "lexical-test-double", embedding_dimensions: vectors[0].length,
    llm_model: llm?.LLM_MODEL ?? null, suite, embedding_cache_hit: cacheHit, embedding_ms: Math.round(embeddingMs),
    prompt_sha256: createHash("sha256").update(RAG_SYSTEM_PROMPT + buildRagPrompt.toString()).digest("hex"),
    scope: "Local exact cosine search with production PDF/chunk/prompt/citation code; excludes hosted pgvector ANN, auth, network streaming and browser rendering. Each live variant evaluates generation; seed and expanded-context metrics are separate. Ablations share the same embedding vectors and decoding settings. No human truth judge.",
    limitations: "Small manually annotated smoke set (see dataset_kind), not a public held-out benchmark. Pattern and refusal checks are heuristics; gold quote citation matches are not semantic entailment. Latencies exclude shared embedding and are not production percentiles.",
    results,
  };
  const output = path.resolve(option("--output", live ? "eval/reports/latest-live.json" : "eval/reports/latest-offline.json"));
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  await writeFile(output.replace(/\.json$/, "") + ".md", renderReportMarkdown(report));
  console.log(`Report: ${output}`);
  if (results.some((result) => result.summary.errors)) process.exitCode = 1;
}

main().catch(() => { console.error("RAG 评测失败，请检查数据集、模型配置或网络；未打印凭据。"); process.exitCode = 1; });
