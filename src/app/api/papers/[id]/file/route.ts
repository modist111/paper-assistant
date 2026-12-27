import { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/user";
import { createClient } from "@/lib/supabase/server";
import { z } from "zod";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "请先登录" }, { status: 401 });
  const { id } = await params;
  const page = z.coerce.number().int().positive().max(100000).safeParse(request.nextUrl.searchParams.get("page") ?? "1");
  if (!z.string().uuid().safeParse(id).success || !page.success) return Response.json({ error: "无效的论文或页码" }, { status: 400 });
  const supabase = await createClient();
  const { data: paper, error } = await supabase.from("documents").select("storage_path,page_count")
    .eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) return Response.json({ error: "读取论文失败" }, { status: 500 });
  if (!paper) return Response.json({ error: "论文不存在" }, { status: 404 });
  if (paper.page_count && page.data > paper.page_count) return Response.json({ error: "页码超出范围" }, { status: 400 });
  const { data, error: signingError } = await supabase.storage.from("papers").createSignedUrl(paper.storage_path, 60);
  if (signingError || !data) return Response.json({ error: "打开原文失败" }, { status: 500 });
  return new Response(null, { status: 302, headers: {
    Location: `${data.signedUrl}#page=${page.data}`, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
  } });
}
