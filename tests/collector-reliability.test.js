import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect } from '../src/collector.js';

const repo = (id, stars = 100, extra = {}) => ({
  full_name: id, name: id.split('/')[1], description: 'A useful tool',
  html_url: 'https://github.com/' + id, stargazers_count: stars,
  archived: false, fork: false, ...extra
});
const response = body => ({ ok: true, status: 200, json: async () => body });
const searchResponse = (items, fields = {}) => response({ items, total_count: items.length, incomplete_results: false, ...fields });
const day = number => new Date(`2026-12-${String(number).padStart(2, '0')}T00:00:00Z`);
const baseCategory = { id: 'tools', name: 'Tools', source: 'github', topic: 'tool', retain_previous: false };

async function fixture(ecosystems = [baseCategory], extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'rankings-reliability-'));
  const paths = { config: join(dir, 'config.json'), output: join(dir, 'rankings.json'), history: join(dir, 'history.json') };
  const settings = { owner_refresh_limit: 0, ecosystems, ...extra };
  await writeFile(paths.config, JSON.stringify(settings));
  await writeFile(paths.output, '{"categories":[],"note":"last good rankings"}\n');
  await writeFile(paths.history, '[{"id":"old/tool","date":"2026-12-01","stars":10}]\n');
  return {
    ...paths, settings,
    run: (fetchImpl, now = day(13)) => collect({ ...paths, fetchImpl, now }),
    data: async () => JSON.parse(await readFile(paths.output, 'utf8')),
    historyData: async () => JSON.parse(await readFile(paths.history, 'utf8')),
    saveSettings: async () => writeFile(paths.config, JSON.stringify(settings)),
    contents: async () => Promise.all([readFile(paths.output, 'utf8'), readFile(paths.history, 'utf8')])
  };
}

test('rejects unsuccessful, incomplete and malformed discovery without changing either published file', async t => {
  const cases = [
    ['HTTP error', async () => ({ ok: false, status: 500, text: async () => 'unavailable' }), /GitHub API 500/],
    ['rate limit beyond retry window', async () => new Response('rate limit exceeded', { status: 429, headers: { 'retry-after': '999' } }), /GitHub API 429/],
    ['network error', async () => { throw Error('connection failed'); }, /connection failed/],
    ['incomplete response', async () => searchResponse([repo('owner/tool')], { incomplete_results: true }), /Incomplete GitHub search/],
    ['missing items', async () => response({ total_count: 10, incomplete_results: false }), /Malformed GitHub search/],
    ['non-array items', async () => response({ items: {}, total_count: 0, incomplete_results: false }), /Malformed GitHub search/],
    ['missing total count', async () => response({ items: [], incomplete_results: false }), /Malformed GitHub search/],
    ['missing completeness flag', async () => response({ items: [], total_count: 0 }), /Malformed GitHub search/],
    ['invalid total count', async () => searchResponse([], { total_count: 1.5 }), /Malformed GitHub search/],
    ['invalid completeness flag', async () => searchResponse([], { incomplete_results: 'false' }), /Malformed GitHub search/],
    ['empty first page contradicts total', async () => searchResponse([], { total_count: 10 }), /total_count contradicts/],
    ['returned items contradict zero total', async () => searchResponse([repo('owner/tool')], { total_count: 0 }), /total_count contradicts/],
    ['invalid repository ID', async () => searchResponse([repo('missing-owner')]), /Malformed GitHub repository/],
    ['missing repository name', async () => searchResponse([{ full_name: 'owner/tool', stargazers_count: 5, archived: false, fork: false }]), /Malformed GitHub repository/],
    ['invalid Stars', async () => searchResponse([repo('owner/tool', '10')]), /Malformed GitHub repository/],
    ['missing archive status', async () => searchResponse([repo('owner/tool', 10, { archived: undefined })]), /Malformed GitHub repository/],
    ['missing fork status', async () => searchResponse([repo('owner/tool', 10, { fork: undefined })]), /Malformed GitHub repository/]
  ];
  for (const [name, fetchImpl, error] of cases) await t.test(name, async () => {
    const f = await fixture();
    const before = await f.contents();
    let calls = 0;
    await assert.rejects(f.run((...args) => { calls++; return fetchImpl(...args); }), error);
    assert.equal(calls, name === 'incomplete response' ? 3 : 1, 'only incomplete search results can retry');
    assert.deepEqual(await f.contents(), before);
  });
});

test('applies fork and archive discovery restrictions before pagination and still filters responses', async () => {
  const f = await fixture();
  const queries = [];
  await f.run(async url => {
    queries.push(new URL(url).searchParams.get('q'));
    return searchResponse([repo('owner/keep'), repo('owner/fork', 500, { fork: true }), repo('owner/archive', 500, { archived: true })]);
  });
  assert.match(queries[0], /fork:false/);
  assert.match(queries[0], /archived:false/);
  assert.deepEqual((await f.data()).categories[0].items.map(item => item.id), ['owner/keep']);
});

test('retries the same incomplete search page twice without admitting partial results', async () => {
  const f = await fixture([{ ...baseCategory, limit: 200 }]);
  const requests = [];
  let secondPageAttempts = 0;
  await f.run(async url => {
    requests.push(url);
    const page = Number(new URL(url).searchParams.get('page') || 1);
    if (page === 1) return searchResponse(Array.from({ length: 100 }, (_, index) => repo('owner/tool-' + index)), { total_count: 101 });
    secondPageAttempts++;
    return searchResponse([repo(secondPageAttempts < 3 ? 'owner/partial' : 'owner/complete')], {
      total_count: 101, incomplete_results: secondPageAttempts < 3
    });
  });
  assert.equal(requests.length, 4);
  assert.equal(new Set(requests.slice(1)).size, 1, 'incomplete pages must retry the identical request');
  const ids = (await f.data()).categories[0].items.map(item => item.id);
  assert.equal(ids.length, 101);
  assert.ok(ids.includes('owner/complete'));
  assert.ok(!ids.includes('owner/partial'));
});

test('preserves published files when a short page cannot satisfy the reported result count', async t => {
  for (const missingPage of [1, 2]) await t.test('missing results on page ' + missingPage, async () => {
    const f = await fixture([{ ...baseCategory, limit: 200 }]);
    const before = await f.contents();
    await assert.rejects(f.run(async url => {
      const page = Number(new URL(url).searchParams.get('page') || 1);
      const count = page === missingPage ? (page === 1 ? 5 : 0) : 100;
      return searchResponse(Array.from({ length: count }, (_, index) => repo('owner/tool-' + ((page - 1) * 100 + index))), { total_count: 200 });
    }), /Incomplete GitHub search page/);
    assert.deepEqual(await f.contents(), before);
  });
});

test('does not count repeated repositories toward page coverage but stops once the requested limit is satisfied', async () => {
  const f = await fixture([{ ...baseCategory, limit: 200 }]);
  const before = await f.contents();
  const fetchImpl = async url => {
    const page = Number(new URL(url).searchParams.get('page') || 1);
    // One item crosses the page boundary, so 200 advertised results yield only 199 distinct repositories.
    return searchResponse(Array.from({ length: 100 }, (_, index) => repo('owner/tool-' + ((page - 1) * 99 + index))), { total_count: 200 });
  };
  await assert.rejects(f.run(fetchImpl), /expected at least 100 distinct repositories, got 99/);
  assert.deepEqual(await f.contents(), before);
  f.settings.ecosystems[0].limit = 150;
  await f.saveSettings();
  await f.run(fetchImpl);
  assert.equal((await f.data()).categories[0].items.length, 150);
});

test('validated retention admits only a matching policy baseline and does not revive legacy classifications', async () => {
  const f = await fixture([{ ...baseCategory, retain_previous: 'validated' }]);
  await writeFile(f.output, JSON.stringify({ categories: [{ id: 'tools', items: [{ id: 'owner/legacy', name: 'legacy', stars: 10 }] }] }));
  await f.run(async url => {
    assert.ok(url.includes('/search/'), 'legacy candidates must not be fetched');
    return searchResponse([repo('owner/current')]);
  }, day(10));
  const baseline = (await f.data()).categories[0];
  assert.match(baseline.policyHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(baseline.items.map(item => item.id), ['owner/current']);

  await f.run(async url => url.includes('/search/') ? searchResponse([]) : response(repo('owner/current', 120)), day(11));
  const retained = (await f.data()).categories[0];
  assert.equal(retained.policyHash, baseline.policyHash);
  assert.equal(retained.items[0].stars, 120);
  assert.equal(retained.items[0].stale, false);
  assert.equal(retained.items[0].lastObservedAt, day(11).toISOString());

  f.settings.ecosystems[0].min_stars = 500;
  await f.saveSettings();
  await f.run(async url => {
    assert.ok(url.includes('/search/'), 'changed policies must not revive old classifications');
    return searchResponse([]);
  }, day(12));
  assert.equal((await f.data()).categories[0].items.length, 0);
});

test('legacy boolean retention reapplies current exclusions, minimum Stars, archive and deletion checks', async () => {
  const f = await fixture([{ ...baseCategory, retain_previous: true, min_stars: 50, exclude: ['owner/excluded'], exclude_patterns: ['unrelated'] }]);
  const names = ['excluded', 'archived', 'fork', 'deleted', 'small', 'changed', 'keep'];
  await writeFile(f.output, JSON.stringify({ categories: [{ id: 'tools', items: names.map(name => ({ id: 'owner/' + name, name, stars: 100 })) }] }));
  await f.run(async url => {
    if (url.includes('/search/')) return searchResponse([]);
    const name = url.split('/').pop();
    assert.notEqual(name, 'excluded');
    if (name === 'deleted') return { ok: false, status: 404 };
    return response(repo('owner/' + name, name === 'small' ? 5 : 100, {
      archived: name === 'archived', fork: name === 'fork', description: name === 'changed' ? 'unrelated' : 'A useful tool'
    }));
  });
  assert.deepEqual((await f.data()).categories[0].items.map(item => item.id), ['owner/keep']);
});

test('rotates the refresh budget globally, marks retained values stale and never fabricates observations', async () => {
  const categories = [
    { ...baseCategory, id: 'front', topic: 'front', retain_previous: 'validated', limit: 100 },
    { ...baseCategory, id: 'later', topic: 'later', retain_previous: 'validated', limit: 100 }
  ];
  const f = await fixture(categories);
  const initial = {
    front: Array.from({ length: 24 }, (_, i) => repo('front/tool-' + String(i).padStart(2, '0'))),
    later: [repo('later/one'), repo('later/two')]
  };
  await f.run(async url => searchResponse(initial[new URL(url).searchParams.get('q').includes('topic:front') ? 'front' : 'later']), day(10));
  const directRequests = [];
  const missingSearch = async url => {
    if (url.includes('/search/')) return searchResponse([]);
    const id = decodeURIComponent(url.split('/repos/')[1]);
    directRequests.push(id);
    return response(repo(id, 110));
  };
  await f.run(missingSearch, day(11));
  assert.equal(directRequests.length, 24);
  const second = await f.data();
  const stale = second.categories.flatMap(category => category.items).filter(item => item.stale);
  assert.deepEqual(stale.map(item => item.id), ['later/one', 'later/two']);
  assert.ok(stale.every(item => item.lastObservedAt === day(10).toISOString()));
  assert.ok(stale.every(item => Object.values(item.periods).every(value => value === null)));
  const todayRows = (await f.historyData()).filter(row => row.date === '2026-12-11');
  assert.equal(todayRows.length, 24);
  assert.ok(todayRows.every(row => !row.id.startsWith('later/')));

  directRequests.length = 0;
  await f.run(missingSearch, day(12));
  assert.equal(directRequests.length, 24);
  assert.deepEqual(directRequests.slice(0, 2), ['later/one', 'later/two']);
  assert.ok((await f.data()).categories.find(category => category.id === 'later').items.every(item => !item.stale));
});

test('reuses fresh metadata discovered in a later category for retained repositories', async () => {
  const f = await fixture([
    { ...baseCategory, id: 'first', topic: 'first', retain_previous: 'validated' },
    { ...baseCategory, id: 'last', topic: 'last', retain_previous: 'validated' }
  ]);
  await f.run(async () => searchResponse([repo('owner/shared')]), day(10));
  await f.run(async url => {
    assert.ok(url.includes('/search/'), 'fresh shared metadata must prevent individual refresh requests');
    return searchResponse(new URL(url).searchParams.get('q').includes('topic:last') ? [repo('owner/shared', 150)] : []);
  }, day(11));
  const result = await f.data();
  assert.ok(result.categories.every(category => category.items[0].stars === 150 && category.items[0].stale === false));
});

test('uses one final repository observation across categories, history and growth calculations', async () => {
  const f = await fixture([
    { ...baseCategory, id: 'first', topic: 'first' },
    { ...baseCategory, id: 'last', topic: 'last' }
  ]);
  await writeFile(f.history, JSON.stringify([{ id: 'owner/shared', date: '2026-12-03', stars: 5 }]));
  let finalFlags = {};
  const fetchImpl = async url => {
    const last = new URL(url).searchParams.get('q').includes('topic:last');
    return searchResponse([repo('owner/shared', last ? 20 : 10, last ? finalFlags : {})]);
  };
  await f.run(fetchImpl, day(10));
  const result = await f.data();
  assert.ok(result.categories.every(category => category.items[0].stars === 20 && category.items[0].periods['7'] === 15));
  assert.deepEqual((await f.historyData()).filter(row => row.date === '2026-12-10'), [{ id: 'owner/shared', date: '2026-12-10', stars: 20 }]);
  for (const [index, flag] of ['archived', 'fork'].entries()) {
    finalFlags = { [flag]: true };
    await f.run(fetchImpl, day(11 + index));
    assert.ok((await f.data()).categories.every(category => category.items.length === 0), 'final ' + flag + ' status applies to every category');
    assert.ok(!(await f.historyData()).some(row => row.date === day(11 + index).toISOString().slice(0, 10)));
  }
});

test('expected repositories are publication assertions, never implicit discovery seeds', async () => {
  const f = await fixture([{ ...baseCategory, expected_repositories: ['owner/expected'] }], { owner_refresh_limit: 100 });
  const before = await f.contents();
  await assert.rejects(f.run(async url => {
    assert.ok(url.includes('/search/'), 'quality failure must not fetch seeds or owner profiles');
    return searchResponse([repo('owner/unexpected')]);
  }), /missing expected repositories: owner\/expected/);
  assert.deepEqual(await f.contents(), before);
});

test('rejects unexpected empty categories but permits an explicit empty category', async () => {
  const f = await fixture([baseCategory], { quality: { reject_empty: true } });
  const before = await f.contents();
  await assert.rejects(f.run(async () => searchResponse([])), /empty category/);
  assert.deepEqual(await f.contents(), before);
  f.settings.ecosystems[0] = { ...baseCategory, allow_empty: true };
  await f.saveSettings();
  await f.run(async () => searchResponse([]));
  assert.equal((await f.data()).categories[0].items.length, 0);
});

test('blocks a large drop with unchanged classification but allows an intentional policy change', async () => {
  const f = await fixture([baseCategory], { quality: { max_drop_fraction: 0.5 } });
  await f.run(async () => searchResponse([1, 2, 3, 4].map(n => repo('owner/tool-' + n))), day(10));
  const before = await f.contents();
  f.settings.ecosystems[0] = { ...baseCategory, name: 'Renamed presentation', group: 'A different group' };
  await f.saveSettings();
  await assert.rejects(f.run(async () => searchResponse([repo('owner/tool-1')]), day(11)), /dropped from 4 to 1 with unchanged policy/);
  assert.deepEqual(await f.contents(), before);
  f.settings.ecosystems[0].min_stars = 50;
  await f.saveSettings();
  await f.run(async () => searchResponse([repo('owner/tool-1')]), day(12));
  assert.equal((await f.data()).categories[0].items.length, 1);
});

test('bounds optional owner metadata requests with owner_refresh_limit', async () => {
  const f = await fixture([baseCategory], { owner_refresh_limit: 1 });
  const owners = [];
  await f.run(async url => {
    if (url.includes('/users/')) {
      const login = url.split('/').pop();
      owners.push(login);
      return response({ login, type: 'User' });
    }
    const q = new URL(url).searchParams.get('q');
    return searchResponse(q.startsWith('user:') ? [] : [repo('a/tool'), repo('b/tool')]);
  });
  assert.equal(owners.length, 1);
  assert.equal(Object.keys((await f.data()).owners).length, 1);
});

test('validates Herdr packages before publication, reuses evidence and preserves files on incomplete checks', async () => {
  const f = await fixture([{ ...baseCategory, validation: 'herdr-plugin', retain_previous: 'validated', expected_repositories: ['owner/plugin'] }], { quality: { reject_empty: true } });
  const manifest = 'id="plugin"\nname="Plugin"\nversion="1.0.0"\nmin_herdr_version="0.8.0"\n[[actions]]\nid="run"\ncommand=["sh","run.sh"]\n';
  let blobs = 0, truncated = false;
  const fetchImpl = async url => {
    if (url.includes('/search/')) return searchResponse([repo('owner/plugin'), repo('owner/integration')]);
    if (url.includes('/git/blobs/')) {
      blobs++;
      return response({ encoding: 'base64', content: Buffer.from(manifest).toString('base64') });
    }
    const plugin = url.includes('/repos/owner/plugin/');
    return response({ sha: plugin ? 'plugin-tree' : 'app-tree', truncated: plugin && truncated,
      tree: plugin ? [{ path: 'plugin/herdr-plugin.toml', type: 'blob', mode: '100644', sha: 'manifest-blob' }] : [] });
  };
  await f.run(fetchImpl, day(10));
  const first = (await f.data()).categories[0];
  assert.deepEqual(first.items.map(item => item.id), ['owner/plugin']);
  assert.deepEqual(first.items[0].validation.paths, ['plugin/herdr-plugin.toml']);
  assert.ok((await f.historyData()).every(row => row.id !== 'owner/integration'));
  assert.equal(blobs, 1);
  await f.run(fetchImpl, day(11));
  assert.equal(blobs, 1, 'unchanged manifests must use prior evidence');
  const before = await f.contents();
  truncated = true;
  await assert.rejects(f.run(fetchImpl, day(12)), /Incomplete GitHub tree/);
  assert.deepEqual(await f.contents(), before);
});
