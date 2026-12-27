const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const load = require('./helpers/load-ts.cjs')();
const { parsePdfBuffer } = load('src/lib/pdf/parse.ts');
const { chunkText, chunkPdfPages } = load('src/lib/pdf/chunk.ts');
const { buildSources, checkCitations } = load('src/lib/ai/citations.ts');
const { scoreCase, summarize, attributeFailure } = load('src/lib/eval/metrics.ts');
const { selectEvidence } = load('src/lib/ai/evidence-policy.ts');
const { cosineSimilarity } = load('src/lib/ai/vector.ts');
const { readChatEvents, encodeChatEvent } = load('src/lib/chat/stream.ts');

const result = (page = 3, version = 1) => ({ similarity: 0.82, chunk: {
  id: 'chunk-uuid', document_id: 'paper-uuid', chunk_index: 73,
  content: 'The lease expires after two minutes.', metadata: { page, citation_version: version },
} });
function byteStream(bytes, size = 1) {
  return new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
    controller.close();
  } });
}

test('PDF physical page mapping survives blank pages and repeated text', async () => {
  const parsed = await parsePdfBuffer(fs.readFileSync(path.join(__dirname, 'fixtures/citation-pages.pdf')));
  assert.equal(parsed.pages.length, 3);
  assert.equal(parsed.pages[1].text, '');
  assert.match(parsed.pages[2].text, /Third-page evidence/);
  const chunks = await chunkPdfPages(parsed.pages, { chunkSize: 70, chunkOverlap: 15 });
  for (const chunk of chunks) {
    const page = parsed.pages[chunk.metadata.page - 1];
    assert.equal(page.text.slice(chunk.metadata.pageStartChar, chunk.metadata.pageEndChar), chunk.content);
    assert.equal(parsed.text.slice(chunk.metadata.startChar, chunk.metadata.endChar), chunk.content);
    assert.equal(chunk.contentHash.length, 64);
  }
  assert(chunks.some((chunk) => chunk.metadata.page === 3));
  assert(!chunks.some((chunk) => chunk.metadata.page === 2));
});

test('repeated overlapping content advances offsets instead of always pointing at first occurrence', async () => {
  const text = 'repeat '.repeat(100);
  const chunks = await chunkText(text, { chunkSize: 100, chunkOverlap: 20 });
  assert(chunks.length > 2);
  for (let i = 1; i < chunks.length; i++) assert(chunks[i].metadata.startChar > chunks[i - 1].metadata.startChar);
  for (const chunk of chunks) assert.equal(text.slice(chunk.metadata.startChar, chunk.metadata.endChar), chunk.content);
});

test('citation IDs match retrieval order, preserve complete text and never invent legacy page locations', () => {
  const sources = buildSources([result()]);
  assert.equal(sources[0].citation_id, 'S1');
  assert.equal(sources[0].chunk_index, 73);
  assert.equal(sources[0].url, '/api/papers/paper-uuid/file?page=3');
  assert.equal(sources[0].content, result().chunk.content);
  const legacy = result(); delete legacy.chunk.metadata.citation_version;
  assert.equal(buildSources([legacy])[0].url, undefined);
  assert.equal(checkCitations('A finding [S1].', sources).status, 'valid');
  assert.equal(checkCitations('A finding [S99].', sources).status, 'invalid');
  assert.equal(checkCitations('A finding [S1, S99].', sources).status, 'invalid');
  assert.deepEqual(checkCitations('A finding [S1, S99].', sources).cited_ids, ['S1', 'S99']);
  assert.equal(checkCitations('A finding [S99](https://example.org).', sources).status, 'invalid');
  assert.equal(checkCitations('A finding.', sources).status, 'missing');
});

test('answer references link to the matching source card, and the card opens the owner-checked PDF route', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ChatMessageBubble } = load('src/components/chat/ChatMessage.tsx');
  const html = renderToStaticMarkup(React.createElement(ChatMessageBubble, { message: {
    id: 'answer-1', role: 'assistant', content: 'Evidence [S1, S99].',
    sources: buildSources([result()]), citation_check: checkCitations('Evidence [S1], unknown [S99].', buildSources([result()])),
  } }));
  assert.match(html, /href="#citation-answer-1-S1"/);
  assert.match(html, /id="citation-answer-1-S1"/);
  assert.match(html, /href="\/api\/papers\/paper-uuid\/file\?page=3"/);
  assert(!html.includes('href="#citation-answer-1-S99"'));
  assert.match(html, /缺失或无效/);
});

test('real encoder and reader handle byte-split Chinese and done, and reject escaped delimiters or truncation', async () => {
  const events = [{ type: 'chunk', content: '中文回答 [S1]' }, { type: 'done', citation_check: { status: 'valid', cited_ids: ['S1'], invalid_ids: [] } }];
  const bytes = Buffer.concat(events.map((event) => Buffer.from(encodeChatEvent(event))));
  assert.deepEqual(await Array.fromAsync(readChatEvents(byteStream(bytes))), events);
  const escaped = Buffer.from('data: {"type":"chunk","content":"x"}\\n\\n');
  await assert.rejects(Array.fromAsync(readChatEvents(byteStream(escaped))), /意外中断/);
  await assert.rejects(Array.fromAsync(readChatEvents(byteStream(encodeChatEvent(events[0])))), /意外中断/);
  const crlf = Buffer.from(new TextDecoder().decode(bytes).replace(/\n/g, '\r\n'));
  assert.deepEqual(await Array.fromAsync(readChatEvents(byteStream(crlf, 7))), events);
});

test('metrics require the annotated quote on the correct page and retain failed cases in denominators', () => {
  const item = { id: 'one', answerable: true, evidence: [{ page: 3, quote: 'lease expires after two minutes' }], answer_patterns: ['two minutes'] };
  const sources = buildSources([result()]);
  const good = scoreCase(item, sources, 'The lease expires after two minutes [S1].');
  assert.equal(good.recall_at_k, 1);
  assert.equal(good.relevant_citation_count, 1);
  assert.equal(scoreCase(item, buildSources([result(1)]), 'two minutes [S1]').recall_at_k, 0);
  const wrongQuote = structuredClone(sources); wrongQuote[0].content = 'Unrelated text on the same page';
  assert.equal(scoreCase(item, wrongQuote, 'two minutes [S1]').recall_at_k, 0);
  const failed = scoreCase(item, [], '', 'model_request_failed');
  const summary = summarize([good, failed], true);
  assert.equal(summary.recall_at_k, 0.5);
  assert.equal(summary.answer_pattern_accuracy, 0.5);
  assert.equal(summary.errors, 1);
  assert.equal(summarize([scoreCase(item, sources, null)], false).answer_pattern_accuracy, null);
});


test('failure attribution separates retrieval misses, evidence underuse and refusal misses', () => {
  const item = { id: 'one', answerable: true, evidence: [{ page: 3, quote: 'lease expires after two minutes' }], answer_patterns: ['two minutes'] };
  const diagnostics = [{ matches: [{ chunk_id: 'x', passes_threshold: false, selected_as_seed: false, selected_in_context: false }] }];
  const miss = scoreCase(item, [], '根据提供的论文片段，无法回答此问题。');
  assert.equal(attributeFailure(item, miss, diagnostics, '根据提供的论文片段，无法回答此问题。'), 'retrieval_miss');
  const available = scoreCase(item, buildSources([result()]), '根据提供的论文片段，无法回答此问题。');
  assert.equal(attributeFailure(item, available, [{ matches: [{ chunk_id: 'chunk-uuid', passes_threshold: true, selected_as_seed: true, selected_in_context: true }] }], '根据提供的论文片段，无法回答此问题。'), 'evidence_underuse');
  const refusalItem = { ...item, answerable: false, evidence: [], answer_patterns: [] };
  const nonRefusal = scoreCase(refusalItem, [], '这是一个猜测。');
  assert.equal(attributeFailure(refusalItem, nonRefusal, [], '这是一个猜测。'), 'refusal_miss');
});

test('page-local evidence expansion is bounded and never crosses pages', () => {
  const make = (id, index, page, text) => ({ chunk: { id, document_id: 'paper-uuid', chunk_index: index, content: text, metadata: { page, citation_version: 1 } }, similarity: 0.7 });
  const seed = make('seed', 10, 2, 'seed');
  const samePage = make('neighbor', 11, 2, 'neighbor');
  const otherPage = make('other', 9, 1, 'wrong page');
  const selected = selectEvidence('paper-uuid', [seed], [seed, samePage, otherPage], { neighborSeeds: 1, maxSources: 2, maxCharacters: 100 });
  assert.deepEqual(selected.map((x) => x.chunk.id), ['seed', 'neighbor']);
});

test('cosine similarity rejects malformed vectors and remains bounded', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.throws(() => cosineSimilarity([1], [1, 0]), /维度/);
  assert.throws(() => cosineSimilarity([NaN], [1]), /无效/);
});
