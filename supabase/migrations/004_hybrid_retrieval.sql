BEGIN;
CREATE INDEX IF NOT EXISTS idx_chunks_lexical ON public.document_chunks
  USING gin (to_tsvector('simple', content));

-- Caller permissions and document RLS apply to both channels. Materialized document subset
-- deliberately uses exact cosine search for single-paper workloads, avoiding global ANN post-filter loss.
CREATE OR REPLACE FUNCTION public.search_hybrid_candidates(
  query_embedding extensions.vector, match_document_id uuid, keyword_query text DEFAULT '',
  dense_count integer DEFAULT 20, lexical_count integer DEFAULT 20, result_count integer DEFAULT 20
) RETURNS TABLE (
  id uuid, document_id uuid, chunk_index integer, content text, metadata jsonb,
  similarity double precision, dense_rank bigint, lexical_rank bigint, fusion_score double precision
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, extensions AS $$
  WITH scoped AS MATERIALIZED (
    SELECT c.* FROM public.document_chunks c JOIN public.documents d ON d.id=c.document_id
    WHERE c.document_id=match_document_id AND d.user_id=(SELECT auth.uid()) AND d.status='ready'
  ), dense AS (
    SELECT c.id, row_number() OVER (ORDER BY c.embedding <=> query_embedding, c.chunk_index) AS rank
    FROM scoped c WHERE c.embedding IS NOT NULL
    ORDER BY c.embedding <=> query_embedding, c.chunk_index LIMIT greatest(1,least(dense_count,50))
  ), lexical AS (
    SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(to_tsvector('simple',c.content),websearch_to_tsquery('simple',keyword_query)) DESC,c.chunk_index) AS rank
    FROM public.document_chunks c JOIN public.documents d ON d.id=c.document_id
    WHERE c.document_id=match_document_id AND d.user_id=(SELECT auth.uid()) AND d.status='ready'
      AND keyword_query<>'' AND to_tsvector('simple',c.content) @@ websearch_to_tsquery('simple',keyword_query)
    ORDER BY ts_rank_cd(to_tsvector('simple',c.content),websearch_to_tsquery('simple',keyword_query)) DESC,c.chunk_index
    LIMIT greatest(1,least(lexical_count,50))
  ), combined AS (
    SELECT coalesce(d.id,l.id) AS id,d.rank AS dense_rank,l.rank AS lexical_rank,
      coalesce(1.0/(60+d.rank),0)+coalesce(1.0/(60+l.rank),0) AS score
    FROM dense d FULL OUTER JOIN lexical l ON d.id=l.id
  )
  SELECT c.id,c.document_id,c.chunk_index,c.content,c.metadata,
    (1-(c.embedding <=> query_embedding))::double precision,x.dense_rank,x.lexical_rank,x.score::double precision
  FROM combined x JOIN scoped c ON c.id=x.id
  ORDER BY x.score DESC,c.chunk_index LIMIT greatest(1,least(result_count,50));
$$;
REVOKE ALL ON FUNCTION public.search_hybrid_candidates(extensions.vector,uuid,text,integer,integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.search_hybrid_candidates(extensions.vector,uuid,text,integer,integer,integer) TO authenticated,service_role;
COMMIT;
NOTIFY pgrst,'reload schema';
