const assert = require('node:assert/strict');
const { test } = require('node:test');
const makeLoader = require('./helpers/load-ts.cjs');
const { NextRequest } = require('next/server');
const id = '33333333-3333-4333-8333-333333333333';
const owner = '11111111-1111-4111-8111-111111111111';
function harness(results, fail = false) {
  let calls = 0;
  const load = makeLoader({
    '@/lib/auth/user': { getAuthenticatedUser: async () => ({ id: owner }) },
    '@/lib/supabase/admin': { supabaseAdmin: { from() { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { id, status: 'ready' } }) }; return q; } } },
    '@/lib/ai/retrieve': { retrieveRelevantChunks: async () => results },
    '@/lib/ai/llm-client': { assertLlmConfigured() {}, LLM_MODEL: 'test', llmClient: { chat: { completions: {
      async create(_body, options) {
        assert(options.signal instanceof AbortSignal);
        calls++;
        return (async function* () {
          yield { choices: [{ delta: { content: '原文证据 [S1]' } }] };
          if (fail) throw Error('upstream failure');
        })();
      },
    } } } },
  });
  return { load, calls: () => calls };
}
test('actual chat handler is consumed by the production frontend parser with matching source IDs', async () => {
  const h = harness([{ similarity: 0.8, chunk: { id: 'chunk', document_id: id, chunk_index: 73, content: 'Original evidence.', metadata: { page: 2, citation_version: 1 } } }]);
  const response = await h.load('src/app/api/chat/route.ts').POST(new NextRequest('http://localhost/api/chat', { method: 'POST', body: JSON.stringify({ paperId: id, question: 'What?' }) }));
  const events = await Array.fromAsync(h.load('src/lib/chat/stream.ts').readChatEvents(response.body));
  assert.equal(events[0].sources[0].citation_id, 'S1');
  assert.equal(events[0].sources[0].page, 2);
  assert.equal(events[1].content, '原文证据 [S1]');
  assert.equal(events.at(-1).citation_check.status, 'valid');
  assert.equal(h.calls(), 1);
});
test('no evidence refuses without calling model and upstream failures use an error event', async () => {
  for (const fail of [false, true]) {
    const h = harness(fail ? [{ similarity: 0.8, chunk: { id: 'chunk', document_id: id, chunk_index: 0, content: 'Evidence', metadata: {} } }] : [], fail);
    const response = await h.load('src/app/api/chat/route.ts').POST(new NextRequest('http://localhost/api/chat', { method: 'POST', body: JSON.stringify({ paperId: id, question: 'What?' }) }));
    const events = await Array.fromAsync(h.load('src/lib/chat/stream.ts').readChatEvents(response.body));
    assert.equal(events.at(-1).type, fail ? 'error' : 'done');
    assert.equal(h.calls(), fail ? 1 : 0);
    if (!fail) assert.match(events[1].content, /无法回答/);
  }
});
