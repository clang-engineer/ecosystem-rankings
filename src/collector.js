import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import { collectAppStoreCategory } from './appstore.js';
import { collectChromeWebStore } from './chrome-web-store.js';
import { validateHerdrPlugin } from './herdr.js';
const sourceAdapters = new Map([
  ['appstore', collectAppStoreCategory],
  ['chrome-web-store', collectChromeWebStore],
]);
const readJson = async (path, fallback) => { const raw = await readFile(path, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; }); return raw.trim() ? JSON.parse(raw) : fallback; };
const daysAgo = (date, days) => new Date(new Date(date).getTime() - days * 86400000).toISOString().slice(0, 10);
const repositoryId = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
function policyHash(category) {
  // Presentation, publication checks and retention do not change classification.
  const ignored = new Set(['name', 'group', 'retain_previous', 'expected_repositories', 'allow_empty']);
  const policy = Object.fromEntries(Object.entries(category).filter(([key]) => !ignored.has(key)));
  return createHash('sha256').update(JSON.stringify(canonical({ version: 1, policy }))).digest('hex');
}
function assertRepository(repo, context) {
  if (!repo || typeof repo.full_name !== 'string' || !repositoryId.test(repo.full_name)
    || typeof repo.name !== 'string' || !repo.name.trim()
    || !Number.isInteger(repo.stargazers_count) || repo.stargazers_count < 0
    || typeof repo.archived !== 'boolean' || typeof repo.fork !== 'boolean') {
    throw Error(`Malformed GitHub repository in ${context}`);
  }
  return repo;
}
function assertSearchResult(result, context, page = 1) {
  if (!result || !Array.isArray(result.items)
    || typeof result.incomplete_results !== 'boolean'
    || !Number.isInteger(result.total_count) || result.total_count < 0) {
    throw Error(`Malformed GitHub search response for ${context}`);
  }
  for (const repo of result.items) assertRepository(repo, context);
  if (result.incomplete_results) throw Object.assign(Error(`Incomplete GitHub search results for ${context}`), { code: 'GITHUB_SEARCH_INCOMPLETE' });
  if (result.items.length > result.total_count || (page === 1 && result.total_count > 0 && result.items.length === 0)) {
    throw Error(`Malformed GitHub search response for ${context}: total_count contradicts returned items`);
  }
  return result.items;
}
function normalize(repo, observedAt) {
  return { id: repo.full_name, name: repo.name, description: repo.description || '', url: repo.html_url,
    stars: repo.stargazers_count, forks: repo.forks_count ?? null, createdAt: repo.created_at ?? null,
    pushedAt: repo.pushed_at ?? null, updatedAt: repo.updated_at ?? null, language: repo.language ?? null,
    license: repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : null,
    topics: repo.topics ?? [], homepage: repo.homepage || null, archived: !!repo.archived, fork: !!repo.fork,
    stale: false, lastObservedAt: observedAt };
}
function validatePublication(category, config, previous, quality) {
  if (quality.reject_empty && config.allow_empty !== true && category.items.length === 0) {
    throw Error(`Quality check failed for ${category.id}: empty category (set allow_empty only when intentional)`);
  }
  const ids = new Set(category.items.map(item => item.id.toLowerCase()));
  const missing = (config.expected_repositories || []).filter(id => !ids.has(id.toLowerCase()));
  if (missing.length) throw Error(`Quality check failed for ${category.id}: missing expected repositories: ${missing.join(', ')}`);
  if (quality.max_drop_fraction != null && previous?.policyHash === category.policyHash && previous.items?.length) {
    const drop = (previous.items.length - category.items.length) / previous.items.length;
    if (drop > quality.max_drop_fraction) {
      throw Error(`Quality check failed for ${category.id}: item count dropped from ${previous.items.length} to ${category.items.length} with unchanged policy`);
    }
  }
}
function delta(history, id, days, today, metric = 'stars') {
  const cutoff = daysAgo(today, days);
  const earlier = history.filter(row => row.id === id && row.date <= cutoff).sort((a,b) => b.date.localeCompare(a.date))[0];
  return earlier ? history.find(row => row.id === id && row.date === today)[metric] - earlier[metric] : null;
}
export async function collect({ config, output, history, token, fetchImpl = fetch, now = new Date() }) {
  const rawConfig = await readFile(config, 'utf8');
  const settings = ['.yml', '.yaml'].includes(extname(config).toLowerCase()) ? YAML.parse(rawConfig) : JSON.parse(rawConfig);
  const periods = settings.periods ?? [7, 30, 0];
  if (!Array.isArray(periods) || !periods.length || new Set(periods).size !== periods.length || periods.some(n => !Number.isInteger(n) || n < 0 || n > 3650)) throw Error('periods must be unique integers from 0 to 3650');
  const defaultPeriod = settings.viewer?.default_period ?? 0;
  if (!periods.includes(defaultPeriod)) throw Error('viewer.default_period must be included in periods');
  const positive = periods.filter(n => n > 0);
  const maxDays = Math.max(0, ...positive);
  if (!Array.isArray(settings?.ecosystems)) throw Error('Config requires ecosystems array');
  const quality = settings.quality ?? {};
  if (!quality || Array.isArray(quality) || typeof quality !== 'object'
    || (quality.reject_empty != null && typeof quality.reject_empty !== 'boolean')
    || (quality.max_drop_fraction != null && (!Number.isFinite(quality.max_drop_fraction) || quality.max_drop_fraction < 0 || quality.max_drop_fraction > 1))) {
    throw Error('Invalid quality settings');
  }
  const ownerRefreshLimit = settings.owner_refresh_limit ?? 100;
  if (!Number.isInteger(ownerRefreshLimit) || ownerRefreshLimit < 0 || ownerRefreshLimit > 100) throw Error('owner_refresh_limit must be an integer from 0 to 100');
  for (const category of settings.ecosystems) {
    if (category.allow_empty != null && typeof category.allow_empty !== 'boolean') throw Error(`Invalid allow_empty for ${category.id}`);
    if (category.expected_repositories != null && (!Array.isArray(category.expected_repositories) || category.expected_repositories.some(id => typeof id !== 'string' || !repositoryId.test(id)))) throw Error(`Invalid expected_repositories for ${category.id}`);
    if (category.retain_previous != null && ![true, false, 'validated'].includes(category.retain_previous)) throw Error(`Invalid retain_previous for ${category.id}`);
    if (category.validation != null && category.validation !== 'herdr-plugin') throw Error(`Unsupported validation for ${category.id}`);
  }
  const date = now.toISOString().slice(0,10);
  const observedAt = now.toISOString();
  let snapshots = await readJson(history, []);
  const previous = await readJson(output, { categories: [] });
  const previousByCategory = new Map((previous.categories || []).map(category => [category.id, category]));
  const categories = [];
  const githubStates = [];
  const repoCache = new Map();
  const readmeCache = new Map();
  const chromeGithubCache = new Map();
  const MAX_README_CHECKS = 12;
  const MAX_PREVIOUS_REFRESHES = 24;
  let lastSearchAt = 0;
  const metrics = { requests: 0, searchWaitMs: 0, retryWaitMs: 0, requestMs: 0 };
  const startedAt = Date.now();
  const report = (label, start, before) => console.log('[collect] ' + label + ' ' + JSON.stringify({ elapsedMs: Date.now() - start, ...Object.fromEntries(Object.keys(metrics).map(key => [key, metrics[key] - (before[key] || 0)])) }));
  const throttleSearch = async () => {
    if (fetchImpl !== fetch) return; // unit tests use a mock transport
    const wait = Math.max(0, 2200 - (Date.now() - lastSearchAt));
    if (wait) { metrics.searchWaitMs += wait; await new Promise(resolve => setTimeout(resolve, wait)); }
    lastSearchAt = Date.now();
  };
  const fetchWithRateLimitRetry = async (url, options) => {
    for (let attempt = 0; ; attempt++) {
      metrics.requests++;
      const requestStart = Date.now();
      const response = await fetchImpl(url, options);
      metrics.requestMs += Date.now() - requestStart;
      if (attempt === 2 || ![403, 429].includes(response.status)) return response;

      const headers = response.headers;
      const exhausted = headers?.get('x-ratelimit-remaining') === '0';
      const retryAfter = headers?.get('retry-after');
      const body = await response.clone().text();
      if (response.status !== 429 && !exhausted && retryAfter == null && !/rate limit exceeded/i.test(body)) return response;

      const reset = Number(headers?.get('x-ratelimit-reset'));
      const delay = retryAfter != null && /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : exhausted && reset > 0
          ? Math.max(0, reset * 1000 - Date.now())
          : 60000 * (attempt + 1);
      if (delay > 120000) return response;
      await response.body?.cancel();
      metrics.retryWaitMs += delay + 1000;
      await new Promise(resolve => setTimeout(resolve, delay + 1000));
    }
  };
  const fetchRepo = async (id, headers) => {
    const key = id.toLowerCase();
    if (!repoCache.has(key)) repoCache.set(key, (async () => {
      const response = await fetchWithRateLimitRetry('https://api.github.com/repos/' + id.split('/').map(encodeURIComponent).join('/'), { headers });
      if (response.status === 404 || response.status === 410) return null;
      if (!response.ok) throw Error('GitHub API ' + response.status + ' refreshing ' + id + ': ' + (await response.text()).slice(0,180));
      return assertRepository(await response.json(), id);
    })());
    return repoCache.get(key);
  };
  for (const category of settings.ecosystems) {
    const categoryStart = Date.now(), before = { ...metrics };
    try {
    const adapter = sourceAdapters.get(category.source);
    if (adapter) {
      const { items, ...metadata } = await adapter(category, { fetchImpl, token, githubCache: chromeGithubCache, previousItems: previousByCategory.get(category.id)?.items || [] });
      categories.push({ id: category.id, name: category.name, group: category.group, source: category.source, ...metadata, policyHash: policyHash(category), items });
      continue;
    }
    if (category.source !== 'github' || (category.topic && !/^[a-z0-9-]+$/i.test(category.topic))) throw Error(`Unsupported source or topic: ${category.id}`);
    const repositories = category.repositories ?? [];
    const exclude = category.exclude ?? [];
    const excludePatterns = category.exclude_patterns ?? [];
    const mode = category.discovery ?? (category.topic || category.searches?.length ? 'topic' : 'curated');
    if (!['topic', 'curated'].includes(mode)) throw Error(`Invalid discovery for ${category.id}`);
    if (!Array.isArray(exclude) || exclude.some(name => !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(name))) throw Error(`Invalid exclude for ${category.id}`);
    if (!Array.isArray(excludePatterns) || excludePatterns.some(pattern => typeof pattern !== 'string' || !pattern.trim())) throw Error(`Invalid exclude_patterns for ${category.id}`);
    const patterns = excludePatterns.map(pattern => {
      try {
        return new RegExp(pattern, 'iu');
      } catch (error) {
        throw Error(`Invalid exclude_patterns for ${category.id}: ${error.message}`);
      }
    });
    const matchesExclusion = item => patterns.some(pattern => pattern.test(item.name || '') || pattern.test(item.description || ''));
    if (!Array.isArray(repositories) || repositories.some(name => !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(name))) throw Error(`Invalid repositories for ${category.id}`);
    if ((mode === 'curated' && repositories.length === 0) || (mode === 'topic' && !category.topic && !(category.searches?.length) && repositories.length === 0)) throw Error(`Provide topic, searches or repositories for ${category.id}`);
    let searches = category.searches ?? [];
    if (!Array.isArray(searches) || searches.some(q => typeof q !== 'string' || !q.trim() || q.length > 150)) throw Error(`Invalid searches for ${category.id}`);
    searches = [...new Set(searches.map(q => q.trim()))];
    const limit = Math.min(1000, Math.max(1, Math.floor(Number(category.limit) || 20)));
    const minStars = category.min_stars ?? 0;
    if (!Number.isInteger(minStars) || minStars < 0) throw Error(`Invalid min_stars for ${category.id}`);
    let readmeSearches = category.readme_searches ?? [];
    if (!Array.isArray(readmeSearches) || readmeSearches.some(q => typeof q !== 'string' || !q.trim() || q.length > 150 || /\bin:/.test(q))) throw Error('Invalid readme_searches');
    readmeSearches = [...new Set(readmeSearches.map(q => q.trim()))];
    const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'ecosystem-rankings', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    const request = async url => {
      const response = await fetchWithRateLimitRetry(url, { headers });
      if (!response.ok) throw Error(`GitHub API ${response.status}: ${(await response.text()).slice(0,180)}`);
      return response.json();
    };
    const queries = mode === 'topic' ? [...new Set([...(category.topic ? [`topic:${category.topic}`] : []), ...searches])] : [];
    const merged = new Map();
    const previousCategoryData = previousByCategory.get(category.id);
    const previousItems = previousCategoryData?.items || [];
    let readmeChecks = 0;
    const searchRepositories = async query => {
      const items = [];
      const seen = new Set();
      const perPage = Math.min(100, limit);
      // Filtering before pagination prevents archived projects and forks from
      // consuming the discovery window. Local filtering still applies below.
      const q = encodeURIComponent(query
        + (/\bfork:/i.test(query) ? '' : ' fork:false')
        + (/\barchived:/i.test(query) ? '' : ' archived:false')
        + (minStars ? ` stars:>=${minStars}` : ''));
      for (let page = 1; items.length < limit; page++) {
        let result, batch;
        for (let attempt = 0; ; attempt++) {
          await throttleSearch();
          result = await request(`https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${perPage}${page > 1 ? `&page=${page}` : ''}`);
          try {
            batch = assertSearchResult(result, `${category.id}: ${query}, page ${page}`, page);
            batch = [...new Map(batch.map(repo => [repo.full_name.toLowerCase(), repo])).values()].filter(repo => !seen.has(repo.full_name.toLowerCase()));
            const required = Math.min(perPage, Math.max(0, Math.min(limit, result.total_count) - items.length));
            if (batch.length < required) {
              throw Object.assign(Error(`Incomplete GitHub search page for ${category.id}: ${query}, page ${page}: expected at least ${required} distinct repositories, got ${batch.length}`), { code: 'GITHUB_SEARCH_INCOMPLETE' });
            }
            break;
          } catch (error) {
            if (error.code !== 'GITHUB_SEARCH_INCOMPLETE' || attempt === 2) throw error;
          }
        }
        for (const repo of batch) {
          seen.add(repo.full_name.toLowerCase());
          repoCache.set(repo.full_name.toLowerCase(), Promise.resolve(repo));
        }
        items.push(...batch);
        if (items.length >= result.total_count) break;
      }
      return items.slice(0, limit);
    };
    for (const query of queries) {
      for (const repo of await searchRepositories(query)) {
        if (!repo.archived && !repo.fork) merged.set(repo.full_name.toLowerCase(), normalize(repo, observedAt));
      }
    }
    // README results are only candidates: verify that the repository introduces itself
    // as the requested type near the beginning of its README.
    const readmeStats = { candidates: 0, accepted: 0 };
    for (const phrase of mode === 'topic' ? readmeSearches : []) {
      for (const repo of await searchRepositories(phrase + ' in:readme')) {
        if (repo.archived || repo.fork || merged.has(repo.full_name.toLowerCase())) continue;
        readmeStats.candidates++;
        if (readmeChecks >= MAX_README_CHECKS) break;
        readmeChecks++;
        const key = repo.full_name.toLowerCase();
        if (!readmeCache.has(key)) readmeCache.set(key, (async () => {
          const response = await fetchWithRateLimitRetry('https://api.github.com/repos/' + repo.full_name.split('/').map(encodeURIComponent).join('/') + '/readme', { headers: { ...headers, Accept: 'application/vnd.github.raw+json' } });
          if (response.status === 404) return '';
          if (!response.ok) throw Error('GitHub README API ' + response.status + ': ' + (await response.text()).slice(0,180));
          return (await response.text()).slice(0, 1800).toLowerCase();
        })());
        const intro = await readmeCache.get(key);
        const expected = phrase.toLowerCase().trim();
        // A mention in a long list of alternatives is not enough. Restrict
        // admission to a self-description near the start of the README.
        const introLines = intro.split('\n').filter(line => line.trim() && !/^\s*(!?\[|<|#|\*\*?\s*https?:)/.test(line)).slice(0, 12).join(' ');
        if (!introLines.includes(expected)) continue;
        // Do not reject candidates based on generic words such as plugin or theme.
        // These terms can be legitimate in other ecosystem categories.
        merged.set(repo.full_name.toLowerCase(), normalize(repo, observedAt));
        readmeStats.accepted++;
      }
    }
    for (const name of repositories) {
      const key = name.toLowerCase();
      if (!merged.has(key)) {
        const repo = await fetchRepo(name, headers);
        if (repo && !repo.archived && !repo.fork) merged.set(repo.full_name.toLowerCase(), normalize(repo, observedAt));
      }
    }
    const hash = policyHash(category);
    const excluded = new Set(exclude.map(name => name.toLowerCase()));
    const eligible = item => typeof item.id === 'string' && repositoryId.test(item.id)
      && !item.archived && !item.fork && !excluded.has(item.id.toLowerCase())
      && Number.isFinite(item.stars) && item.stars >= minStars && !matchesExclusion(item);
    const result = { id: category.id, name: category.name, ...(typeof category.group === 'string' && category.group.trim() ? { group: category.group.trim() } : {}), source: 'github', topic: category.topic || null, searches: mode === 'topic' ? searches : [], readmeSearches: mode === 'topic' ? readmeSearches : [], readmeStats, searchSort: mode === 'topic' ? 'stars' : null, searchLimit: mode === 'topic' ? limit : null, minStars, discovery: mode, metric: 'stars', policyHash: hash, items: [] };
    categories.push(result);
    githubStates.push({ category, result, merged, eligible, previousItems, previousCategoryData, headers, request });
    } finally { report(category.id, categoryStart, before); }
  }
  // Discover every category first, then refresh missing repositories globally in
  // observation-age order. The per-run budget cannot starve later categories.
  const retentionStart = Date.now(), retentionBefore = { ...metrics };
  const retained = new Map();
  for (const state of githubStates) {
    const { category, result, merged, previousItems, previousCategoryData, eligible } = state;
    if (result.discovery !== 'topic' || category.retain_previous === false) continue;
    if (category.retain_previous === 'validated' && previousCategoryData?.policyHash !== result.policyHash) continue;
    for (const item of previousItems) {
      if (!eligible(item) || merged.has(item.id.toLowerCase())) continue;
      const key = item.id.toLowerCase();
      const lastObservedAt = item.lastObservedAt || previous.updatedAt || null;
      if (!retained.has(key)) retained.set(key, []);
      retained.get(key).push({ state, item, lastObservedAt });
    }
  }
  const retainedQueue = [...retained].sort(([a, aa], [b, bb]) => {
    const age = entries => Math.min(...entries.map(entry => Date.parse(entry.lastObservedAt) || 0));
    return age(aa) - age(bb) || a.localeCompare(b);
  });
  let previousRefreshes = 0;
  for (const [key, entries] of retainedQueue) {
    const refresh = repoCache.has(key) || previousRefreshes < MAX_PREVIOUS_REFRESHES;
    if (refresh) {
      if (!repoCache.has(key)) previousRefreshes++;
      const repo = await fetchRepo(entries[0].item.id, entries[0].state.headers);
      for (const { state } of entries) {
        if (repo && !repo.archived && !repo.fork) state.merged.set(repo.full_name.toLowerCase(), normalize(repo, observedAt));
      }
    } else {
      for (const { state, item, lastObservedAt } of entries) state.merged.set(key, { ...item, stale: true, lastObservedAt });
    }
  }
  report('retained-repositories', retentionStart, retentionBefore);
  const validationStart = Date.now(), validationBefore = { ...metrics };
  const herdrValidation = { valid: 0, invalid: 0, cached: 0, rejected: [] };
  for (const state of githubStates) {
    const { category, result, merged, eligible, previousItems, request } = state;
    const priorItems = new Map(previousItems.filter(item => typeof item.id === 'string').map(item => [item.id.toLowerCase(), item]));
    const items = [];
    for (const candidate of merged.values()) {
      let item = candidate;
      // A repository can be observed by several queries during the same run.
      // Use its final metadata everywhere so categories and history agree.
      if (!item.stale && repoCache.has(item.id.toLowerCase())) {
        const repo = await repoCache.get(item.id.toLowerCase());
        if (!repo || repo.archived || repo.fork) continue;
        item = normalize(repo, observedAt);
      }
      if (!eligible(item)) continue;
      if (category.validation === 'herdr-plugin') {
        const validation = await validateHerdrPlugin(item.id, { request, now, previous: priorItems.get(item.id.toLowerCase())?.validation ?? null });
        if (validation.cached) herdrValidation.cached++;
        if (!validation.valid) {
          herdrValidation.invalid++;
          if (herdrValidation.rejected.length < 150) herdrValidation.rejected.push({ id: item.id, reason: validation.reason });
          continue;
        }
        herdrValidation.valid++;
        item.validation = validation.evidence;
      }
      items.push({ ...item, description: Array.from(String(item.description || '').trim()).slice(0, 500).join('') });
    }
    result.items = items.sort((a,b) => b.stars - a.stars || a.id.localeCompare(b.id));
  }
  if (herdrValidation.valid + herdrValidation.invalid) console.log('[collect] herdr-validation ' + JSON.stringify({ ...herdrValidation, rejectedOmitted: herdrValidation.invalid - herdrValidation.rejected.length }));
  // Refuse an untrustworthy replacement before updating either file or spending
  // additional API requests on optional owner profiles.
  for (let i = 0; i < categories.length; i++) validatePublication(categories[i], settings.ecosystems[i], previousByCategory.get(categories[i].id), quality);
  report('validation', validationStart, validationBefore);
  const observations = new Map();
  const historyCategories = categories.filter(category => !category.snapshotOnly);
  for (const category of historyCategories) {
    const metric = category.metric;
    for (const item of category.items) if (!item.stale) observations.set(item.id, { id: item.id, date, [metric]: item[metric] });
  }
  snapshots = snapshots.filter(row => row.date !== date || !observations.has(row.id)).concat([...observations.values()]);
  for (const category of historyCategories) {
    const metric = category.metric;
    category.items = category.items.map(item => ({ ...item, periods: Object.fromEntries(positive.map(days => [String(days), item.stale ? null : delta(snapshots, item.id, days, date, metric)])) }));
  }
  // Owner metadata is shared across categories and refreshed weekly.
  const owners = {};
  const ownerNames = new Map();
  for (const category of categories.filter(c => c.source === 'github')) for (const item of category.items) {
    const login = item.id.split('/')[0];
    ownerNames.set(login.toLowerCase(), login);
  }
  const ownerHeaders = { Accept: 'application/vnd.github+json', 'User-Agent': 'ecosystem-rankings', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const ownerStart = Date.now(), ownerBefore = { ...metrics };
  let ownerRequests = 0;
  const ownerQueue = [...ownerNames].sort(([a], [b]) => {
    const age = key => previous.owners?.[key]?.fetchedAt || '';
    return age(a).localeCompare(age(b));
  });
  for (const [key, login] of ownerQueue) {
    const cached = previous.owners?.[key];
    if (cached) owners[key] = cached;
    if (cached?.fetchedAt && cached.fetchedAt >= daysAgo(date, 7) && Array.isArray(cached.projects)) continue;
    // Bound extra API traffic; uncached owners are picked up on subsequent runs.
    if (ownerRequests >= ownerRefreshLimit) continue;
    ownerRequests++;
    try {
      const response = await fetchWithRateLimitRetry('https://api.github.com/users/' + encodeURIComponent(login), { headers: ownerHeaders });
      if (!response.ok) continue;
      const profile = await response.json();
      if (!profile.login) continue;
      owners[key] = { ...cached, login: profile.login, name: profile.name ?? null, type: profile.type ?? null, followers: profile.followers ?? null, publicRepos: profile.public_repos ?? null, createdAt: profile.created_at ?? null, fetchedAt: now.toISOString() };
      // Search public repositories by owner and Stars; exclude forks and archives.
      // This is a bounded sample of popular projects, not a contribution history.
      try {
        await throttleSearch();
        const query = (profile.type === 'Organization' ? 'org:' : 'user:') + profile.login + ' fork:false archived:false';
        const result = await fetchWithRateLimitRetry('https://api.github.com/search/repositories?q=' + encodeURIComponent(query) + '&sort=stars&order=desc&per_page=6', { headers: ownerHeaders });
        if (result.ok) {
          const data = await result.json();
          owners[key].projects = assertSearchResult(data, 'owner ' + login).filter(repo => !repo.fork && !repo.archived && repo.stargazers_count > 0).slice(0, 6).map(repo => ({ id: repo.full_name, stars: repo.stargazers_count }));
        }
      } catch (error) {
        console.warn('Owner projects unavailable for ' + login + ': ' + error.message);
      }
    } catch (error) {
      console.warn('Owner metadata unavailable for ' + login + ': ' + error.message);
    }
  }
  report('owners', ownerStart, ownerBefore);
  snapshots = snapshots.filter(row => row.date >= daysAgo(date, maxDays + 7));
  await mkdir(dirname(output), { recursive: true });
  await mkdir(dirname(history), { recursive: true });
  await writeFile(history, JSON.stringify(snapshots,null,2)+'\n');
  await writeFile(output, JSON.stringify({ updatedAt: now.toISOString(), periods, defaultPeriod, categories, owners },null,2)+'\n');
  report('total', startedAt, {});
  console.log(`Collected ${categories.length} categories into ${output}`);
}
