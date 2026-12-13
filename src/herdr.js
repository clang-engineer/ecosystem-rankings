import TOML from '@iarna/toml';

// This checks a distributable manifest, not installation or runtime compatibility.
// The topic is a marketplace discovery hint, not an installation requirement.
const VERSION = 1;
const MANIFEST = 'herdr-plugin.toml';
export const HERDR_LIMITS = Object.freeze({ manifests: 64, bytes: 128 * 1024 });
const REQUIRED = ['id', 'name', 'version', 'min_herdr_version'];
const RUNTIME_SECTIONS = ['startup', 'actions', 'events', 'panes'];
const NON_PLUGIN_DIR = /^(?:tests?|__tests__|fixtures?|testdata|docs?|templates?)$/i;
const EXAMPLE_DIR = /^(?:examples?|samples?)$/i;
const EXAMPLE_REPO = /(?:^|[._-])(?:examples?|samples?|templates?)(?:[._-]|$)/i;
const nonemptyString = value => typeof value === 'string' && value.trim().length > 0;
const isManifestPath = path => typeof path === 'string' && path.split('/').at(-1) === MANIFEST;

function manifestProblem(manifest) {
  const missing = REQUIRED.filter(key => !nonemptyString(manifest[key]));
  if (missing.length) return 'missing-metadata:' + missing.join(',');
  if (!/^[a-z0-9._:-]+$/i.test(manifest.id)) return 'invalid-plugin-id';
  let commands = 0;
  for (const section of ['build', ...RUNTIME_SECTIONS]) {
    const entries = manifest[section];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) return 'invalid-entrypoints:' + section;
    for (const entry of entries) {
      if (!entry || !Array.isArray(entry.command) || !entry.command.length || !entry.command.every(nonemptyString)) {
        return 'invalid-command:' + section;
      }
      if (section !== 'build') commands++;
    }
  }
  return commands ? null : 'no-runtime-entrypoint';
}

function readBlob(blob, repoId, path) {
  if (!blob || blob.encoding !== 'base64' || typeof blob.content !== 'string') {
    throw Error(`Malformed GitHub blob for ${repoId}/${path}`);
  }
  if (Number.isFinite(blob.size) && blob.size > HERDR_LIMITS.bytes) return { problem: 'manifest-too-large' };
  const encoded = blob.content.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw Error(`Malformed GitHub blob encoding for ${repoId}/${path}`);
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (Number.isFinite(blob.size) && blob.size !== bytes.length) {
    throw Error(`Incomplete GitHub blob for ${repoId}/${path}`);
  }
  if (bytes.length > HERDR_LIMITS.bytes) return { problem: 'manifest-too-large' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    return { problem: 'manifest-not-utf8' };
  }
}

/**
 * request(url) returns parsed GitHub JSON and throws for transport/HTTP errors.
 * A complete tree proves absence. A failed or truncated request proves nothing.
 * Tree/blob SHAs pin all file reads, even if the default branch moves mid-run.
 */
export async function validateHerdrPlugin(repoId, { request, now = new Date(), previous = null } = {}) {
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repoId) || typeof request !== 'function') {
    throw Error('Herdr validation requires a repository id and request function');
  }
  const base = 'https://api.github.com/repos/' + repoId.split('/').map(encodeURIComponent).join('/');
  const tree = await request(base + '/git/trees/HEAD?recursive=1');
  if (!tree || !nonemptyString(tree.sha) || !Array.isArray(tree.tree) || typeof tree.truncated !== 'boolean') {
    throw Error(`Malformed GitHub tree while validating Herdr plugin ${repoId}`);
  }
  if (tree.truncated) throw Error(`Incomplete GitHub tree while validating Herdr plugin ${repoId}`);
  if (tree.tree.some(entry => !entry || typeof entry.path !== 'string' || !nonemptyString(entry.type))) {
    throw Error(`Malformed GitHub tree entry while validating Herdr plugin ${repoId}`);
  }
  const checkedAt = new Date(now).toISOString();
  if (previous?.kind === 'herdr-plugin' && previous.version === VERSION && previous.valid === true &&
      previous.treeSha === tree.sha && Array.isArray(previous.paths) && previous.paths.length && previous.paths.every(isManifestPath)) {
    return { valid: true, reason: null, evidence: { ...previous, checkedAt }, rejected: [], cached: true };
  }

  const exampleRepository = EXAMPLE_REPO.test(repoId.split('/')[1]);
  const paths = [], rejected = [];
  const manifests = tree.tree.filter(entry => entry.type === 'blob' && entry.mode !== '120000' && isManifestPath(entry.path));
  const candidates = [];
  for (const entry of manifests) {
    const directories = entry.path.split('/').slice(0, -1);
    if (directories.some(dir => NON_PLUGIN_DIR.test(dir)) || (!exampleRepository && directories.some(dir => EXAMPLE_DIR.test(dir)))) {
      rejected.push({ path: entry.path, reason: 'example-or-fixture-path' });
      continue;
    }
    candidates.push(entry);
  }
  // A very large collection is an uncompleted check, not evidence of no plugins.
  if (candidates.length > HERDR_LIMITS.manifests) {
    throw Error(`Herdr manifest limit exceeded for ${repoId}: ${candidates.length} > ${HERDR_LIMITS.manifests}`);
  }
  for (const entry of candidates) {
    if (!nonemptyString(entry.sha)) throw Error(`Missing GitHub blob SHA for ${repoId}/${entry.path}`);
    if (Number.isFinite(entry.size) && entry.size > HERDR_LIMITS.bytes) {
      rejected.push({ path: entry.path, reason: 'manifest-too-large' });
      continue;
    }
    const blob = readBlob(await request(base + '/git/blobs/' + encodeURIComponent(entry.sha)), repoId, entry.path);
    if (blob.problem) {
      rejected.push({ path: entry.path, reason: blob.problem });
      continue;
    }
    let manifest;
    try {
      manifest = TOML.parse(blob.text);
    } catch {
      rejected.push({ path: entry.path, reason: 'invalid-toml' });
      continue;
    }
    const problem = manifestProblem(manifest);
    if (problem) rejected.push({ path: entry.path, reason: problem });
    else paths.push(entry.path);
  }
  paths.sort();
  const valid = paths.length > 0;
  return {
    valid,
    reason: valid ? null : manifests.length ? 'no-valid-plugin-manifest' : 'no-plugin-manifest',
    evidence: { kind: 'herdr-plugin', version: VERSION, valid, treeSha: tree.sha, paths, checkedAt,
      ...(exampleRepository ? { examplesOnly: true } : {}) },
    rejected,
    cached: false,
  };
}
