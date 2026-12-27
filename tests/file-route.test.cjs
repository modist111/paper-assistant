const assert = require('node:assert/strict');
const { test } = require('node:test');
const makeLoader = require('./helpers/load-ts.cjs');
const { NextRequest } = require('next/server');
const owner = '11111111-1111-4111-8111-111111111111';
const id = '33333333-3333-4333-8333-333333333333';
test('PDF route checks page bounds and creates a short-lived private, uncached page link', async () => {
  let signs = 0;
  const load = makeLoader({
    '@/lib/auth/user': { getAuthenticatedUser: async () => ({ id: owner }) },
    '@/lib/supabase/server': { createClient: async () => ({
      from(table) {
        assert.equal(table, 'documents');
        const filters = {};
        const query = { select: () => query, eq(key,value) { filters[key] = value; return query; },
          async maybeSingle() { assert.deepEqual(filters, { id, user_id: owner }); return { data: { storage_path: owner + '/test.pdf', page_count: 4 } }; } };
        return query;
      },
      storage: { from(bucket) { assert.equal(bucket,'papers'); return {
        async createSignedUrl(key, seconds) { signs++; assert.equal(key, owner+'/test.pdf'); assert.equal(seconds,60); return { data: { signedUrl: 'https://example.supabase.co/private.pdf?token=test' } }; },
      }; } },
    }) },
  });
  const route = load('src/app/api/papers/[id]/file/route.ts');
  const params = { params: Promise.resolve({ id }) };
  for (const page of ['0', '5', 'NaN', '1.2']) {
    assert.equal((await route.GET(new NextRequest('http://localhost/api/file?page='+page),params)).status,400);
  }
  assert.equal(signs,0);
  const response = await route.GET(new NextRequest('http://localhost/api/file?page=3'),params);
  assert.equal(response.status,302);
  assert.equal(response.headers.get('location'),'https://example.supabase.co/private.pdf?token=test#page=3');
  assert.match(response.headers.get('cache-control'),/private, no-store/);
  assert.equal(signs,1);
});
