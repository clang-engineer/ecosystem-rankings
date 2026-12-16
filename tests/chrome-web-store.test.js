import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect } from '../src/collector.js';
import { collectChromeWebStore } from '../src/chrome-web-store.js';

const origin = 'https://chromewebstore.google.com';
const category = { id: 'extensions', name: 'Extensions', source: 'chrome-web-store', category_url: origin + '/category/extensions' };
const ids = ['a', 'b', 'c', 'd'].map(letter => letter.repeat(32));
const detail = ids.map((id, i) => `/detail/card-${i}/${id}`);
const html = body => new Response(body, { headers: { 'Content-Type': 'text/html' } });
const listing = (title, users = '') => `<title>${title} - Chrome Web Store</title>
  <script>var fake = '900M users';</script><span>${users}</span><button>Add to Chrome</button><p>200 users</p>`;
const cards = detail.map(path => `<a href=".${path}?hl=ko">Card</a>`).join('');

async function paths(t, ecosystems) {
  const root = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = { config: join(root, 'ecosystems.json'), output: join(root, 'rankings.json'), history: join(root, 'history.json') };
  await writeFile(files.config, JSON.stringify({ ecosystems }));
  return files;
}

test('discovers store-only extensions, keeps displayed ties, and excludes missing values from history', async t => {
  const app = { id: 'apps', name: 'Apps', source: 'appstore', searches: ['utility'] };
  const files = await paths(t, [app, { ...category, category_url: category.category_url + '?hl=ko' }]);
  const calls = [];
  const fetchImpl = async (raw, options) => {
    const url = new URL(raw);
    calls.push(url);
    if (url.hostname === 'itunes.apple.com') return Response.json({ results: [{ trackId: 123, trackName: 'Utility', userRatingCount: 17 }] });
    assert.equal(url.origin, origin);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(url.search, '?hl=en');
    if (url.pathname === '/category/extensions') return html(cards + `
      <a href="/detail/renamed/${ids[0]}">Duplicate ID</a>
      <a href="https://elsewhere.example/detail/card/${'e'.repeat(32)}">External</a>
      <script>const x = '<a href="/detail/script/${'f'.repeat(32)}">Not a card</a>';</script>`);
    const index = detail.indexOf(url.pathname);
    assert.ok(index >= 0);
    return html(listing(['First &amp; Best', 'Second', 'Third', 'Unlisted count'][index], ['300K users', '300,000 users', '80K users', ''][index]));
  };
  await collect({ ...files, token: 'mock-token', fetchImpl, now: new Date('2026-12-16T00:00:00Z') });
  const { categories } = JSON.parse(await readFile(files.output, 'utf8'));
  const [appStore, chrome] = categories;
  assert.equal(appStore.metric, 'ratingsCount');
  assert.equal(appStore.country, 'us');
  assert.deepEqual(appStore.searches, ['utility']);
  assert.deepEqual(appStore.items[0].periods, { 7: null, 30: null });
  assert.equal(chrome.metric, 'displayUsers');
  assert.equal(chrome.sourceUrl, category.category_url);
  assert.deepEqual(chrome.coverage, { scope: 'initial-category-page', discovered: 4, attempted: 4, ranked: 3, partial: true });
  assert.deepEqual(chrome.items.map(item => item.rank), [1, 1, 3, null]);
  assert.deepEqual(chrome.items.map(item => item.displayUsers), ['300K', '300,000', '80K', null]);
  assert.equal(chrome.items[0].name, 'First & Best');
  assert.equal(chrome.items[3].name, 'Unlisted count');
  assert.ok(chrome.items.every(item => !Object.hasOwn(item, 'periods') && item.id.startsWith('chrome-web-store:')));
  assert.deepEqual(JSON.parse(await readFile(files.history, 'utf8')), [{ id: 'appstore:us:123', date: '2026-12-16', ratingsCount: 17 }]);
  assert.equal(calls.length, 6);
});

test('bounds discovery and rejects a category outside the store', async () => {
  const fetchImpl = async url => url.includes('/category/') ? html(cards) : html(listing('First', '10K users'));
  const result = await collectChromeWebStore({ ...category, limit: 1 }, { fetchImpl });
  assert.deepEqual(result.coverage, { scope: 'initial-category-page', discovered: 4, attempted: 1, ranked: 1, partial: true });
  await assert.rejects(collectChromeWebStore({ ...category, category_url: `${origin}@elsewhere.example/category/extensions` }, {
    fetchImpl: () => assert.fail('must validate the host before fetching'),
  }), /HTTPS Chrome Web Store extension category/);
});

test('discovers from configured searches and fetches each extension only once', async () => {
  const config = { searches: ['first search', ' other search ', 'first search'] };
  const first = `${origin}/search/first%20search?hl=en`;
  const second = `${origin}/search/other%20search?hl=en`;
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    if (url === first) return html(`<a href=".${detail[0]}">First</a>`);
    if (url === second) return html(`<a href="/detail/renamed/${ids[0]}">Duplicate</a><a href=".${detail[1]}">Second</a>`);
    return html(listing(url.includes(ids[0]) ? 'First' : 'Second', '20K users'));
  };
  const result = await collectChromeWebStore(config, { fetchImpl });
  assert.deepEqual(calls, [first, second, ...detail.slice(0, 2).map(path => origin + path + '?hl=en')]);
  assert.deepEqual(result.sourceUrls, [first.replace('?hl=en', ''), second.replace('?hl=en', '')]);
  assert.deepEqual(result.coverage, { scope: 'initial-search-pages', discovered: 2, attempted: 2, ranked: 2, partial: false });
  assert.deepEqual(result.items.map(item => item.rank), [1, 1]);
});

test('rejects ambiguous configuration or failed discovery before fetching listings', async () => {
  const never = () => assert.fail('invalid discovery settings must not trigger a request');
  await assert.rejects(collectChromeWebStore({ ...category, searches: ['some term'] }, { fetchImpl: never }), /not both/);
  for (const searches of [[], [''], ['..'], ['line\nbreak']]) {
    await assert.rejects(collectChromeWebStore({ searches }, { fetchImpl: never }), /searches must contain/);
  }
  await assert.rejects(collectChromeWebStore({ searches: ['first', 'second'] }, { fetchImpl: async url => {
    if (url.includes('/search/first')) return html(cards);
    if (url.includes('/search/second')) return html('<title>No cards</title>');
    assert.fail('a missing discovery page must not produce a ranking');
  } }), /No extension cards/);
});

test('a category with no readable counts preserves prior publication', async t => {
  const files = await paths(t, [category]);
  const previous = JSON.stringify({ categories: [{ id: category.id, items: [] }] });
  await writeFile(files.output, previous);
  await writeFile(files.history, '[]');
  const fetchImpl = async url => url.includes('/category/') ? html(cards) : html(listing('No users shown'));
  await assert.rejects(collect({ ...files, fetchImpl }), /No Chrome Web Store user counts/);
  assert.equal(await readFile(files.output, 'utf8'), previous);
  assert.equal(await readFile(files.history, 'utf8'), '[]');
});
