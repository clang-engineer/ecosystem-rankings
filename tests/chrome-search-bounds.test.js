import test from 'node:test';
import assert from 'node:assert/strict';
import { collectChromeWebStore } from '../src/chrome-web-store.js';

const html = body => new Response(body, { headers: { 'Content-Type': 'text/html' } });
const link = letter => '<a href="/detail/tool/' + letter.repeat(32) + '">Extension</a>';
const listing = () => html('<title>Tool - Chrome Web Store</title><span>10K users</span><button>Add to Chrome</button>');

test('supports up to twenty search terms and rejects twenty-one before requests', async () => {
  const searches = Array.from({ length: 20 }, (_, i) => 'term-' + i);
  const calls = [];
  const result = await collectChromeWebStore({ searches }, { fetchImpl: async url => {
    calls.push(url);
    return url.includes('/search/') ? html(link('a')) : listing();
  } });
  assert.equal(result.sourceUrls.length, 20);
  assert.equal(calls.length, 21);
  assert.equal(result.coverage.discovered, 1);
  await assert.rejects(collectChromeWebStore({ searches: [...searches, 'extra'] }, {
    fetchImpl: () => assert.fail('reject before fetching'),
  }), /1 to 20 non-empty terms/);
});

test('interleaves search pages and deduplicates extensions before applying the listing limit', async () => {
  const attempted = [];
  const result = await collectChromeWebStore({ searches: ['early', 'late'], limit: 3 }, { fetchImpl: async url => {
    if (url.includes('/search/early')) return html(link('a') + link('b') + link('c') + link('d'));
    if (url.includes('/search/late')) return html(link('e') + link('a') + link('f'));
    attempted.push(new URL(url).pathname.split('/').at(-1)[0]);
    return listing();
  } });
  assert.deepEqual(attempted, ['a', 'e', 'b']);
  assert.deepEqual(result.coverage, { scope: 'initial-search-pages', discovered: 6, attempted: 3, ranked: 3, partial: true });
});
