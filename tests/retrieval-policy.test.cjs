const assert = require('node:assert/strict');
const { test } = require('node:test');
const makeLoader = require('./helpers/load-ts.cjs');
const doc = '33333333-3333-4333-8333-333333333333';
const user = '11111111-1111-4111-8111-111111111111';
const row = (id, index, page, document = doc) => ({
  id, document_id: document, chunk_index: index, content: id, similarity: 0.7,
  metadata: { page, citation_version: 1 }, embedding: '[1,0]',
});
function harness(profile = 'baseline', identity = user) {
  const queries = [], rpcs = [];
  let embeds = 0;
  const client = {
    auth: { getUser: async () => ({ data: { user: identity ? { id: identity } : null } }) },
    from(table) {
      const filters = {};
      const q = {
        select() { return q; }, eq(key, value) { filters[key] = value; return q; },
        in(key, value) { filters[key] = value; return q; },
        async maybeSingle() { queries.push({ table, filters }); return { data: { id: doc, status: 'ready' } }; },
        then(resolve, reject) { queries.push({ table, filters }); return Promise.resolve({ data: [row('previous', 9, 2), row('next', 11, 2), row('foreign', 11, 2, 'foreign-document'), row('other-page', 9, 1)] }).then(resolve, reject); },
      };
      return q;
    },
    async rpc(name, args) { rpcs.push({ name, args }); return { data: [row('seed', 10, 2)] }; },
  };
  const load = makeLoader({
    '@/lib/ai/rag-profile': { RAG_PROFILE: profile },
    // Relative imports are resolved to file modules by the test loader, so use the env-independent API option below.
    '@/lib/supabase/server': { createClient: async () => client },
    './embed': { EMBEDDING_MODEL: 'BAAI/bge-m3', embedText: async () => { embeds++; return [1, 0]; } },
    './rag-profile': { RAG_PROFILE: profile },
    './rerank': { rerankCandidates: async (_question, candidates) => ({ results: candidates.map((candidate) => ({ ...candidate, rerank_score: 0.9 })) }) },
  });
  return { retrieve: load('src/lib/ai/retrieve.ts').retrieveRelevantChunks, queries, rpcs, embeds: () => embeds };
}
test('default retrieval retains threshold 0.6 and does not read neighbors', async () => {
  const h = harness();
  const result = await h.retrieve('question', { documentId: doc });
  assert.equal(h.rpcs[0].args.similarity_threshold, 0.6);
  assert.equal(h.rpcs[0].args.match_document_id, doc);
  assert.deepEqual(h.queries, [{ table: 'documents', filters: { id: doc, user_id: user } }]);
  assert.equal(result.length, 1);
});
test('expanded retrieval reads bounded neighbors through user client and excludes foreign documents and pages', async () => {
  const h = harness('expanded');
  const result = await h.retrieve('question', { documentId: doc });
  assert.equal(h.rpcs[0].args.similarity_threshold, 0.4);
  assert.deepEqual(result.map((r) => r.chunk.id), ['previous', 'seed', 'next']);
  assert.deepEqual(h.queries[1], { table: 'document_chunks', filters: { document_id: doc, chunk_index: [9, 11] } });
  assert.equal(result[0].retrieval_origin, 'neighbor');
  assert.equal(result[0].similarity, 1);
});
test('retrieval verifies login before embedding or neighbor access', async () => {
  const h = harness('expanded', null);
  await assert.rejects(h.retrieve('question', { documentId: doc }), /登录/);
  assert.equal(h.embeds(), 0);
  assert.equal(h.queries.length, 0);
  assert.equal(h.rpcs.length, 0);
});

test('hybrid profiles call the restricted RPC with document identity and original query keywords', async () => {
  for (const profile of ['hybrid', 'hybrid-rerank']) {
    const h = harness(profile);
    const results = await h.retrieve('MPT-30B uses what?', { documentId: doc });
    assert.equal(h.rpcs[0].name, 'search_hybrid_candidates');
    assert.equal(h.rpcs[0].args.match_document_id, doc);
    assert.equal(h.rpcs[0].args.keyword_query, '"mpt-30b" OR "uses"');
    assert.equal(results[0].retrieval_origin, 'hybrid');
    assert.equal(results[0].chunk.document_id, doc);
    if (profile === 'hybrid-rerank') assert.equal(results[0].rerank_score, 0.9);
  }
});
