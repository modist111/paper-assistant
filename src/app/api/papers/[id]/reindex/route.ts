import { after, NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/user";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { runNextIndexJob } from "@/lib/indexing/jobs";
import { assertEmbeddingConfigured } from "@/lib/ai/embed";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "请先登录" }, { status: 401 });
  const { id } = await params;
  const { data: paper, error } = await supabaseAdmin.from("documents").select("id").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) return Response.json({ error: "读取论文失败" }, { status: 500 });
  if (!paper) return Response.json({ error: "论文不存在" }, { status: 404 });
  try { assertEmbeddingConfigured(); } catch { return Response.json({ error: "Embedding 服务未配置" }, { status: 503 }); }
  const { data, error: jobError } = await supabaseAdmin.rpc("reindex_document_for_citations", { p_document_id: id, p_user_id: user.id });
  if (jobError) return Response.json({ error: "创建任务失败，请确认已执行 003 迁移" }, { status: 500 });
  if (!data) return Response.json({ error: "论文已有索引任务，请等待完成" }, { status: 409 });
  after(async () => { await runNextIndexJob(id).catch(() => console.error("[Reindex] 后台任务启动失败，等待 worker 接手")); });
  return Response.json({ success: true }, { status: 202 });
}
