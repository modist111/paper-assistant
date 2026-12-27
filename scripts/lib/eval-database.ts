import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { readFile } from "node:fs/promises";
import type { DocumentChunk, RetrievalResult } from "../../src/types";

export const EVAL_USER = "11111111-1111-4111-8111-111111111111";
export function documentUuid(index: number): string { return `33333333-3333-4333-8333-${String(index + 1).padStart(12, "0")}`; }

export async function createEvalDatabase(documents: { id: string; uuid: string; title: string }[], chunks: DocumentChunk[]) {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    CREATE TABLE storage.buckets(id text PRIMARY KEY,public boolean NOT NULL DEFAULT false);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA public,auth,storage,extensions TO anon,authenticated,service_role;
    GRANT SELECT ON storage.objects TO authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
    SET search_path=public,extensions;`);
  for (const name of ["001_init.sql", "002_auth_and_index_jobs.sql", "003_citation_reindex.sql", "004_hybrid_retrieval.sql"])
    await db.exec(await readFile("supabase/migrations/" + name, "utf8"));
  await db.query("INSERT INTO auth.users(id) VALUES ($1)", [EVAL_USER]);
  for (const doc of documents) await db.query("INSERT INTO documents(id,user_id,title,filename,storage_path,status) VALUES($1,$2,$3,$4,$5,'ready')",
    [doc.uuid, EVAL_USER, doc.title, doc.id + ".pdf", EVAL_USER + "/" + doc.id + ".pdf"]);
  for (const chunk of chunks) await db.query("INSERT INTO document_chunks(id,document_id,chunk_index,content,content_hash,metadata,embedding) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::vector)",
    [chunk.id, chunk.document_id, chunk.chunk_index, chunk.content, chunk.content_hash, JSON.stringify(chunk.metadata), JSON.stringify(chunk.embedding)]);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [EVAL_USER]);
  await db.exec("SET ROLE authenticated");
  return db;
}

interface CandidateRow { id: string; document_id: string; chunk_index: number; content: string; metadata: DocumentChunk["metadata"]; similarity: number; dense_rank: number | null; lexical_rank: number | null; fusion_score: number }
export async function hybridCandidates(db: PGlite, documentId: string, embedding: number[], keywordQuery: string, count = 20): Promise<RetrievalResult[]> {
  const { rows } = await db.query<CandidateRow>("SELECT * FROM search_hybrid_candidates($1::vector,$2,$3,20,20,$4)", [JSON.stringify(embedding), documentId, keywordQuery, count]);
  return rows.map((row) => ({ chunk: { ...row, content_hash: "", created_at: "" }, similarity: row.similarity,
    dense_rank: row.dense_rank === null ? null : Number(row.dense_rank), lexical_rank: row.lexical_rank === null ? null : Number(row.lexical_rank),
    fusion_score: row.fusion_score, retrieval_origin: "hybrid" }));
}
