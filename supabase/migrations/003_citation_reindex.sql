-- Adds an explicit owner-authorized reindex path. Existing rows are not reindexed automatically.
BEGIN;
CREATE OR REPLACE FUNCTION public.reindex_document_for_citations(p_document_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE paper public.documents; job public.document_index_jobs;
BEGIN
  -- Serializes simultaneous first-time reindex requests, including legacy documents without a job row.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_document_id::text, 0));
  SELECT * INTO job FROM public.document_index_jobs WHERE document_id = p_document_id FOR UPDATE;
  IF FOUND AND (job.status = 'queued' OR (job.status = 'processing' AND job.lease_expires_at > now())) THEN
    RETURN false;
  END IF;
  SELECT * INTO paper FROM public.documents WHERE id = p_document_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.document_index_jobs(document_id,user_id) VALUES(p_document_id,p_user_id)
    ON CONFLICT (document_id) DO UPDATE SET status='queued', attempts=0, next_attempt_at=now(),
      lease_token=NULL, lease_expires_at=NULL, step='queued', completed_chunks=0, total_chunks=0,
      last_error=NULL, updated_at=now();
  UPDATE public.documents SET status='processing', error_message=NULL WHERE id=p_document_id;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.reindex_document_for_citations(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reindex_document_for_citations(uuid,uuid) TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
