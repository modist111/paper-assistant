const assert = require('node:assert/strict');
const { test } = require('node:test');
const load = require('./helpers/load-ts.cjs')();
const { createEvalDatabase, hybridCandidates, EVAL_USER, documentUuid } = load('scripts/lib/eval-database.ts');
const { keywordQuery } = load('src/lib/ai/hybrid-policy.ts');

test('real PostgreSQL FTS and RRF rescue exact names and enforce user/document/status boundaries', async (t) => {
  const id = documentUuid(0), other = documentUuid(1);
  const vector = (first) => [first, Math.sqrt(1 - first * first), ...Array(1022).fill(0)];
  const chunks = Array.from({ length: 8 }, (_, i) => ({
    id: `44444444-4444-4444-0001-${String(i + 1).padStart(12, '0')}`, document_id: id, chunk_index: i,
    content: i === 7 ? 'ExactModel-9 uses a 768 dimensional encoder.' : 'General scientific retrieval information.',
    content_hash: 'test', metadata: { page: 1, citation_version: 1 }, created_at: '', embedding: vector(i === 7 ? 0.2 : 0.99 - i * 0.01),
  }));
  const db = await createEvalDatabase([{ id: 'one', uuid: id, title: 'one' }, { id: 'two', uuid: other, title: 'two' }], chunks);
  t.after(() => db.close());
  const queryVector = [1, ...Array(1023).fill(0)];
  const dense = await hybridCandidates(db, id, queryVector, '', 8);
  assert.equal(dense.at(-1).chunk.chunk_index, 7);
  assert(dense.every((row) => row.lexical_rank === null));
  const hybrid = await hybridCandidates(db, id, queryVector, keywordQuery('ExactModel-9 的 encoder 是多少维？'), 8);
  assert.equal(hybrid[0].chunk.chunk_index, 7);
  assert.equal(hybrid[0].lexical_rank, 1);
  assert.equal(hybrid[0].dense_rank, 8);
  assert.equal(hybrid.length, 8);
  assert.equal(new Set(hybrid.map((row) => row.chunk.id)).size, 8);
  assert.equal((await hybridCandidates(db, other, queryVector, 'ExactModel-9')).length, 0);
  await db.exec('RESET ROLE');
  await db.query("UPDATE documents SET status='processing' WHERE id=$1", [id]);
  await db.exec('SET ROLE authenticated');
  assert.equal((await hybridCandidates(db, id, queryVector, 'ExactModel-9')).length, 0);
  await db.exec('RESET ROLE');
  await db.query("UPDATE documents SET status='ready' WHERE id=$1", [id]);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", ['22222222-2222-4222-8222-222222222222']);
  await db.exec('SET ROLE authenticated');
  assert.equal((await hybridCandidates(db, id, queryVector, 'ExactModel-9')).length, 0);
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(hybridCandidates(db, id, queryVector, 'ExactModel-9'), /permission denied/);
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [EVAL_USER]);
  await db.exec('SET ROLE authenticated');
  assert.equal((await hybridCandidates(db, id, queryVector, "x'); DROP TABLE documents; --")).length, 8);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM documents')).rows[0].n, 2);
});

test('lexical query preserves Latin entities and numbers without reading annotations', () => {
  assert.equal(keywordQuery('MPT-30B-Instruct 和 MPT-30B-Instruct 的 0613 版本？'), '"mpt-30b-instruct" OR "0613"');
  assert.equal(keywordQuery('这篇论文的作者是谁？'), '');
  assert.equal(keywordQuery('What model does DPR use?'), '"dpr"');
});

test('reranker maps validated indexes back to original citations and rejects duplicates or incomplete output', async () => {
  const { rerankCandidates } = load('src/lib/ai/rerank.ts');
  const previousFetch = global.fetch;
  const previousKey = process.env.RERANK_API_KEY;
  process.env.RERANK_API_KEY = 'test-private-key';
  const candidates = [0, 1].map((index) => ({ chunk: { id: 'c' + index, document_id: 'd', chunk_index: index, content: 'source ' + index, metadata: { page: index + 1 } }, similarity: 0.5 }));
  try {
    global.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.documents, ['source 0', 'source 1']);
      assert.equal(body.top_n, 2);
      return Response.json({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }], meta: { tokens: { input_tokens: 42 }, billed_units: { input_tokens: 42 } } });
    };
    const result = await rerankCandidates('question', candidates);
    assert.equal(result.results[0].chunk.id, 'c1');
    assert.equal(result.results[0].chunk.metadata.page, 2);
    assert.equal(result.billedTokens, 42);
    global.fetch = async () => Response.json({ results: [{ index: 0, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }] });
    await assert.rejects(rerankCandidates('q', candidates), /无效索引/);
    global.fetch = async () => Response.json({ results: [{ index: 0, relevance_score: 0.9 }] });
    await assert.rejects(rerankCandidates('q', candidates), /不完整/);
    global.fetch = async () => new Response('unavailable', { status: 503 });
    await assert.rejects(rerankCandidates('q', candidates), (error) => error.status === 503);
  } finally { global.fetch = previousFetch; if (previousKey === undefined) delete process.env.RERANK_API_KEY; else process.env.RERANK_API_KEY = previousKey; }
});
