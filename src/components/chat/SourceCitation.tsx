import { Card, CardContent } from "@/components/ui/card";
import type { SourceReference } from "@/types";

export function SourceCitation({ sources, idPrefix, citedIds = [] }: {
  sources: SourceReference[]; idPrefix: string; citedIds?: string[];
}) {
  if (!sources.length) return null;
  return <div className="mt-3 space-y-2">
    <p className="text-xs font-medium text-muted-foreground">原文证据（可展开核对）：</p>
    {sources.map((source) => <Card key={source.citation_id} id={`${idPrefix}-${source.citation_id}`} className="scroll-mt-20 bg-muted/50">
      <CardContent className="p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium">[{source.citation_id}]
            {source.page !== undefined ? ` · PDF 第 ${source.page} 页` : " · 旧索引无页码"}
            {citedIds.includes(source.citation_id) ? " · 回答已引用" : " · 检索证据"}
          </span>
          <span className="text-muted-foreground">相似度 {source.similarity.toFixed(3)}</span>
        </div>
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">{source.content.slice(0, 140)}{source.content.length > 140 ? "…" : ""}</summary>
          <p className="mt-2 whitespace-pre-wrap text-sm">{source.content}</p>
        </details>
        {source.url && source.location_verified ? <a href={source.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs text-primary underline">打开 PDF 第 {source.page} 页</a>
          : <p className="mt-2 text-xs text-muted-foreground">该证据尚无可靠页码，请在论文详情中重新索引。</p>}
      </CardContent>
    </Card>)}
  </div>;
}
