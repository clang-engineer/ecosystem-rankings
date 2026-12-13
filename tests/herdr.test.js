import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHerdrPlugin, HERDR_LIMITS } from '../src/herdr.js';

const now = new Date('2026-12-13T06:00:00Z');
const metadata = 'id = "example.tool"\nname = "Tool"\nversion = "1.0.0"\nmin_herdr_version = "0.7.0"\n';
const manifest = metadata + '\n[[actions]]\nid = "open"\ncommand = ["bash", "open.sh"]\n';
function fixture(files, { sha = 'tree-1', truncated = false } = {}) {
  const requests = [];
  const blobs = new Map();
  const entries = files.map(([path, content], index) => {
    const blobSha = 'blob-' + index;
    blobs.set(blobSha, { encoding: 'base64', content: Buffer.from(content).toString('base64'), size: Buffer.byteLength(content) });
    return { path, sha: blobSha, type: 'blob', mode: '100644', size: Buffer.byteLength(content) };
  });
  const request = async url => {
    requests.push(url);
    if (url.endsWith('/git/trees/HEAD?recursive=1')) return { sha, tree: entries, truncated };
    const blob = blobs.get(url.split('/').at(-1));
    assert.ok(blob, 'unexpected request: ' + url);
    return blob;
  };
  return { request, requests, entries };
}

test('accepts root and nested plugin manifests without requiring a GitHub topic', async () => {
  const f = fixture([
    ['herdr-plugin.toml', manifest],
    ['plugins/herdr/herdr-plugin.toml', metadata + '\n[[panes]]\nid="view"\ncommand=["node", "view.js"]\n'],
  ]);
  const result = await validateHerdrPlugin('owner/tool', { request: f.request, now });
  assert.equal(result.valid, true);
  assert.deepEqual(result.evidence.paths, ['herdr-plugin.toml', 'plugins/herdr/herdr-plugin.toml']);
  assert.equal(result.evidence.checkedAt, now.toISOString());
  assert.equal(result.evidence.treeSha, 'tree-1');
  assert.equal(f.requests.length, 3);
  assert.ok(f.requests.slice(1).every(url => url.includes('/git/blobs/blob-')));
});

test('a related app with no manifest does not qualify as a TUI plugin', async () => {
  const f = fixture([['README.md', 'Integrates with Herdr.']]);
  const result = await validateHerdrPlugin('owner/mobile-app', { request: f.request, now });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'no-plugin-manifest');
  assert.equal(f.requests.length, 1);
});

test('rejects malformed TOML, missing metadata, and manifests without runnable commands', async t => {
  for (const [name, content, reason] of [
    ['syntax', metadata + '[[actions]\n', 'invalid-toml'],
    ['missing version', manifest.replace('version = "1.0.0"\n', ''), 'missing-metadata:version'],
    ['wrong metadata type', manifest.replace('name = "Tool"', 'name = 5'), 'missing-metadata:name'],
    ['invalid plugin id', manifest.replace('example.tool', 'bad/id'), 'invalid-plugin-id'],
    ['metadata only', metadata, 'no-runtime-entrypoint'],
    ['build only', metadata + '\n[[build]]\ncommand=["make"]\n', 'no-runtime-entrypoint'],
    ['empty command', metadata + '\n[[actions]]\ncommand=[]\n', 'invalid-command:actions'],
    ['shell string', metadata + '\n[[actions]]\ncommand="bash open.sh"\n', 'invalid-command:actions'],
    ['wrong section type', metadata + '\n[actions]\ncommand=["bash"]\n', 'invalid-entrypoints:actions'],
  ]) {
    await t.test(name, async () => {
      const f = fixture([['herdr-plugin.toml', content]]);
      const result = await validateHerdrPlugin('owner/tool', { request: f.request, now });
      assert.equal(result.valid, false);
      assert.equal(result.rejected[0].reason, reason);
    });
  }
});

test('one valid manifest admits the repository while recording rejected manifests', async () => {
  const f = fixture([['broken/herdr-plugin.toml', 'name="Only name"'], ['working/herdr-plugin.toml', manifest]]);
  const result = await validateHerdrPlugin('owner/tool', { request: f.request, now });
  assert.equal(result.valid, true);
  assert.deepEqual(result.evidence.paths, ['working/herdr-plugin.toml']);
  assert.equal(result.rejected.length, 1);
});

test('fixture, documentation and generic example files cannot admit an unrelated repository', async () => {
  const f = fixture([
    ['tests/fixtures/herdr-plugin.toml', manifest],
    ['docs/herdr-plugin.toml', manifest],
    ['templates/herdr-plugin.toml', manifest],
    ['examples/herdr-plugin.toml', manifest],
  ]);
  const result = await validateHerdrPlugin('owner/tool', { request: f.request, now });
  assert.equal(result.valid, false);
  assert.equal(result.rejected.length, 4);
  assert.equal(f.requests.length, 1);
});

test('a dedicated example collection remains identifiable as examples', async () => {
  const f = fixture([['agent-notify/herdr-plugin.toml', manifest]]);
  const result = await validateHerdrPlugin('owner/herdr-plugin-examples', { request: f.request, now });
  assert.equal(result.valid, true);
  assert.equal(result.evidence.examplesOnly, true);
});

test('does not misreport a truncated tree or malformed API response as no plugin', async () => {
  const f = fixture([], { truncated: true });
  await assert.rejects(validateHerdrPlugin('owner/tool', { request: f.request }), /Incomplete GitHub tree/);
  for (const response of [ {}, { sha: 'x', tree: [] }, { sha: 'x', tree: [{}], truncated: false } ]) {
    await assert.rejects(validateHerdrPlugin('owner/tool', { request: async () => response }), /Malformed GitHub tree/);
  }
});

test('tree and manifest request failures propagate instead of excluding the repository', async () => {
  const failure = new Error('GitHub API 403 rate limited');
  await assert.rejects(validateHerdrPlugin('owner/tool', { request: async () => { throw failure; } }), error => error === failure);
  const f = fixture([['herdr-plugin.toml', manifest]]);
  await assert.rejects(validateHerdrPlugin('owner/tool', {
    request: async url => url.includes('/git/blobs/') ? Promise.reject(failure) : f.request(url),
  }), error => error === failure);
});

test('reuses successful validation only when the immutable tree SHA and validator version match', async () => {
  const f = fixture([['herdr-plugin.toml', manifest]]);
  const first = await validateHerdrPlugin('owner/tool', { request: f.request, now });
  const next = fixture([['herdr-plugin.toml', manifest]]);
  const second = await validateHerdrPlugin('owner/tool', { request: next.request, now, previous: first.evidence });
  assert.equal(second.valid, true);
  assert.equal(second.cached, true);
  assert.equal(next.requests.length, 1);

  const changed = fixture([], { sha: 'tree-2' });
  const removed = await validateHerdrPlugin('owner/tool', { request: changed.request, now, previous: first.evidence });
  assert.equal(removed.valid, false);

  const newerValidator = fixture([['herdr-plugin.toml', manifest]]);
  await validateHerdrPlugin('owner/tool', { request: newerValidator.request, now, previous: { ...first.evidence, version: 0 } });
  assert.equal(newerValidator.requests.length, 2);
});

test('symlink manifests and git submodules are not mistaken for package contents', async () => {
  const f = fixture([['herdr-plugin.toml', manifest], ['submodule/herdr-plugin.toml', manifest]]);
  f.entries[0].mode = '120000';
  f.entries[1].type = 'commit';
  const result = await validateHerdrPlugin('owner/tool', { request: f.request, now });
  assert.equal(result.valid, false);
  assert.equal(f.requests.length, 1);
});

test('records oversized manifests and refuses a check beyond the manifest count limit', async () => {
  const f = fixture([['herdr-plugin.toml', manifest]]);
  f.entries[0].size = HERDR_LIMITS.bytes + 1;
  const result = await validateHerdrPlugin('owner/tool', { request: f.request, now });
  assert.equal(result.valid, false);
  assert.equal(result.rejected[0].reason, 'manifest-too-large');
  assert.equal(f.requests.length, 1);
  const many = fixture(Array.from({ length: HERDR_LIMITS.manifests + 1 }, (_, i) => [i + '/herdr-plugin.toml', manifest]));
  await assert.rejects(validateHerdrPlugin('owner/tool', { request: many.request, now }), /manifest limit exceeded/);
});

test('rejects a malformed blob API payload without interpreting it as an invalid plugin', async () => {
  const f = fixture([['herdr-plugin.toml', manifest]]);
  await assert.rejects(validateHerdrPlugin('owner/tool', {
    request: async url => url.includes('/git/blobs/') ? { encoding: 'base64', content: '**not-base64**' } : f.request(url),
  }), /Malformed GitHub blob encoding/);
  await assert.rejects(validateHerdrPlugin('owner/tool', {
    request: async url => url.includes('/git/blobs/')
      ? { encoding: 'base64', content: Buffer.from('partial').toString('base64'), size: 999 }
      : f.request(url),
  }), /Incomplete GitHub blob/);
});
