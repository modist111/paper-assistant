import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { attributeFailure, scoreCase, summarize, type EvalCase } from "../src/lib/eval/metrics";
import { renderReportMarkdown } from "../src/lib/eval/report";
import type { SourceReference } from "../src/types";

async function main() {
  const [reportPath, datasetPath] = process.argv.slice(2);
  if (!reportPath || !datasetPath) throw new Error("用法: npm run eval:rescore -- report.json dataset.json");
  const bytes = await readFile(datasetPath);
  const dataset = JSON.parse(bytes.toString()) as { cases: EvalCase[] };
  const report = JSON.parse(await readFile(reportPath, "utf8"));
  if (report.dataset_sha256 !== createHash("sha256").update(bytes).digest("hex")) throw new Error("数据集校验和不匹配，不能重算旧报告");
  for (const result of report.results) {
    result.rows = result.rows.map((row: { id: string; sources: SourceReference[]; answer: string | null; error: string | null; gold_diagnostics?: { matches: { chunk_id: string; passes_threshold: boolean; selected_as_seed: boolean; selected_in_context: boolean }[] }[] }) => {
      const item = dataset.cases.find((item) => item.id === row.id);
      if (!item) throw new Error("报告存在未知题目");
      const score = scoreCase(item, row.sources, row.answer, row.error ?? undefined);
      return { ...row, ...score, failure_category: attributeFailure(item, score, row.gold_diagnostics ?? [], row.answer) };
    });
    result.summary = summarize(result.rows, result.generation);
  }
  report.rescored_at = new Date().toISOString();
  report.scoring_version = "strict-v2-plus-mixed-refusal-diagnostics";
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  await writeFile(reportPath.replace(/\.json$/, "") + ".md", renderReportMarkdown(report));
  console.log("已重算指标，原始问题、来源、回答和耗时保留；未调用模型");
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "报告重算失败"); process.exitCode = 1; });
