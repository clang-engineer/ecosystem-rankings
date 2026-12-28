const origin = 'https://chromewebstore.google.com';
const categoryPath = /^\/category\/extensions(?:\/[a-z0-9_-]+)*\/?$/;
const listingPath = /^\/detail\/(?:[^/]+\/)?([a-p]{32})\/?$/;
const badge = /(?<![\d,.])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?[KMB]?\+?)\s+users\b/g;
const exponents = { K: 3, M: 6, B: 9 };
const entities = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ' };

const decode = text => text.replace(/&(#x[\da-f]+|#\d+|amp|apos|quot|lt|gt|nbsp);/gi, (literal, entity) => {
  if (entity[0] !== '#') return entities[entity.toLowerCase()];
  const value = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  return value <= 0x10ffff ? String.fromCodePoint(value) : literal;
});
// shortcut: only parse card links and the visible listing header, revisit if the storefront stops emitting them in HTML.
const markup = html => html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
const text = html => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function categoryUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw Error('Chrome Web Store requires a category_url'); }
  if (url.origin !== origin || url.username || url.password || !categoryPath.test(url.pathname)) {
    throw Error('Expected an HTTPS Chrome Web Store extension category URL');
  }
  return origin + url.pathname.replace(/\/$/, '');
}

function discoveryPages(category) {
  if (category.searches === undefined) return [categoryUrl(category.category_url)];
  if (category.category_url !== undefined) throw Error('Choose Chrome Web Store searches or category_url, not both');
  const { searches } = category;
  if (!Array.isArray(searches) || !searches.length || searches.length > 20 || searches.some(term =>
    typeof term !== 'string' || !term.trim() || term.trim().length > 100 || /^\.{1,2}$/.test(term.trim()) || /[\x00-\x1f\x7f]/.test(term))) {
    throw Error('Chrome Web Store searches must contain 1 to 20 non-empty terms of up to 100 characters');
  }
  return [...new Set(searches.map(term => term.trim()))].map(term => origin + '/search/' + encodeURIComponent(term));
}

function discover(html) {
  const entries = new Map();
  for (const [, href] of markup(html).matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"']+)["']/gi)) {
    let url;
    try { url = new URL(decode(href), origin + '/'); } catch { continue; }
    const id = url.pathname.match(listingPath)?.[1];
    if (url.origin === origin && !url.username && !url.password && id && !entries.has(id)) {
      entries.set(id, origin + url.pathname.replace(/\/$/, ''));
    }
  }
  if (!entries.size) throw Error('No extension cards found on a Chrome Web Store discovery page');
  return entries;
}

// Preserve the store's rounded rating count, rather than inventing an exact count.
const ratingCount = /(?<![\d,.])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?[KMB]?\+?)\s+ratings?\b(?!\s+are\b)/i;
const dateLabel = '([A-Za-z]{3,9} \\d{1,2}, \\d{4})';
function parseDate(label) {
  const parts = label?.match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/);
  if (!parts) return null;
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const month = months.findIndex(m => m === parts[1] || m.slice(0,3) === parts[1]);
  if (month < 0) return null;
  const day = Number(parts[2]), year = Number(parts[3]);
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0,10);
}

function listingMetrics(header, visible) {
  // New listing header and the previous contiguous "4.4 (753 ratings)" layout.
  const ratingMatch = header.match(/(?:^|\s)([0-5](?:\.\d+)?)\s+Ratings are updated daily\b/i)
    || header.match(/(?:^|\s)([0-5](?:\.\d+)?)\s*\(\s*(?:\d[\d,.]*[KMB]?\+?)\s+ratings?\s*\)/i);
  const rating = ratingMatch ? Number(ratingMatch[1]) : null;
  const displayRatings = header.match(ratingCount)?.[1] ?? null;
  const updatedLabel = header.match(new RegExp(dateLabel + '\\s+latest update\\b','i'))?.[1]
    ?? visible.match(new RegExp('\\bDetails\\s+Version\\s+\\S+\\s+Updated\\s+' + dateLabel,'i'))?.[1];
  return { rating: rating !== null && rating >= 0 && rating <= 5 ? rating : null,
    displayRatings, updatedAt: parseDate(updatedLabel) };
}

// Only accept explicit listing publisher labels, not names inferred from descriptions.
function listingIdentity(page) {
  const attr = (tag, name) => tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27)', 'i'))?.slice(1).find(v => v !== undefined);
  const meta = [...page.matchAll(/<meta\b[^>]*>/gi)].map(m => m[0])
    .find(tag => attr(tag, 'name')?.toLowerCase() === 'description');
  const summary = decode(attr(meta || '', 'content') || '').replace(/\s+/g, ' ').trim();
  const description = summary.length > 240 ? summary.slice(0,239).trimEnd() + '…' : summary || null;

  // Publisher link in the listing header; verified domains are shown as labels too.
  const header = page.split(/Add to Chrome/i)[0];
  const links = [...header.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  const candidates = links.filter(([,attrs]) =>
    attr(attrs,'class')?.split(/\s+/).includes('cJI8ee') ||
    attr(attrs,'data-publisher-id') !== undefined);
  const publishers = [...new Set(candidates.map(([, ,label]) => text(label)).filter(label => label && label.length <= 200))];
  const offeredBy = text(page.match(/<div\b[^>]*>\s*Offered by\s*<\/div>\s*<div\b[^>]*>([^<]*)<\/div>/i)?.[1] || '');
  return { publisher: publishers.length === 1 ? publishers[0] : offeredBy && offeredBy.length <= 200 ? offeredBy : null, description };
}

// Only inspect the extension's own publisher/header, overview, details and support,
// never reviews or related extension cards. A reciprocal Store link is required.
function repositoryId(raw) {
  try {
    const url = new URL(decode(raw));
    if (url.origin !== 'https://github.com' || url.username || url.password) return null;
    const [owner, repo] = url.pathname.split('/').slice(1);
    if (![owner, repo].every(p => p && /^[a-z0-9_.-]+$/i.test(p) && p !== '.' && p !== '..')) return null;
    if (['topics','orgs','users','marketplace','settings','search','features','sponsors'].includes(owner.toLowerCase())) return null;
    const name = repo.replace(/\.git$/i,'');
    return name ? owner + '/' + name : null;
  } catch { return null; }
}
function githubCandidates(page) {
  const sections = [...page.matchAll(/<section\b[^>]*>([\s\S]*?)<\/section>/gi)]
    .map(m => m[1]).filter(section => ['Overview','Details','Support'].includes(text(section.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || '')));
  const listing = [page.split(/Add to Chrome/i)[0], ...sections].join(' ');
  const links = [...decode(listing).matchAll(/https:\/\/github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/[^\s<>"'()[\]]*)?/gi)];
  const ids = [...new Set(links.map(m => repositoryId(m[0].replace(/[.,;:]+$/,''))?.toLowerCase()).filter(Boolean))];
  return ids.length <= 8 ? ids : [];
}
function storeId(raw) {
  try {
    const url = new URL(raw);
    if (!['https://chromewebstore.google.com','https://chrome.google.com'].includes(url.origin) || url.username || url.password) return null;
    return url.pathname.match(/^\/(?:webstore\/)?detail\/(?:[^/]+\/)?([a-p]{32})\/?$/)?.[1] ?? null;
  } catch { return null; }
}
function readmeStoreIds(readme) {
  return new Set([...readme.matchAll(/https:\/\/(?:chromewebstore\.google\.com|chrome\.google\.com)\/[^\s<>"'()[\]]+/gi)]
    .map(m => storeId(m[0].replace(/[.,;:]+$/,''))).filter(Boolean));
}
async function verifiedGithub(candidates, extensionId, {fetchImpl, token, githubCache}) {
  const headers = {Accept:'application/vnd.github+json','User-Agent':'ecosystem-rankings',...(token ? {Authorization:'Bearer '+token} : {})};
  const fetchRepo = async id => {
    if (!githubCache.has(id)) githubCache.set(id,(async()=>{
      try {
        const endpoint='https://api.github.com/repos/'+id.split('/').map(encodeURIComponent).join('/');
        const options={headers,redirect:'error',signal:AbortSignal.timeout(10000)};
        const response=await fetchImpl(endpoint,options);
        if (!response.ok) return null;
        const repo=await response.json();
        if (repo.private !== false || repo.full_name?.toLowerCase() !== id || !Number.isSafeInteger(repo.stargazers_count) || repo.stargazers_count < 0) return null;
        const storeIds=new Set([storeId(repo.homepage)].filter(Boolean));
        // A homepage already provides reciprocal evidence. Otherwise inspect its README.
        try {
          const readme=await fetchImpl(endpoint+'/readme',{...options,signal:AbortSignal.timeout(10000),headers:{...headers,Accept:'application/vnd.github.raw+json'}});
          if (readme.ok) {
            const body=await readme.text();
            if (body.length <= 1_000_000) for (const id of readmeStoreIds(body)) storeIds.add(id);
          }
        } catch { /* A verified homepage remains available. */ }
        return { id:repo.full_name, stars:repo.stargazers_count, storeIds };
      } catch { return null; }
    })());
    return githubCache.get(id);
  };
  const matches=(await Promise.all(candidates.map(fetchRepo))).filter(repo=>repo?.storeIds.has(extensionId));
  return matches.length === 1 ? {github:{id:matches[0].id,stars:matches[0].stars,verifiedBy:'reciprocal-store-link'}} : matches.length > 1 ? {githubMatchAmbiguous:true} : {};
}

function parseListing(html) {
  const page = markup(html);
  const name = text(page.match(/<title\b[^>]*>([^<]*)<\/title\s*>/i)?.[1] || '').replace(/ - Chrome Web Store$/, '');
  const visible = text(page);
  const button = visible.indexOf('Add to Chrome');
  if (!name || name === 'Chrome Web Store' || button < 0) throw Error('Expected a Chrome Web Store listing header');
  const counts = [...visible.slice(0, button).matchAll(badge)];
  if (counts.length > 1) throw Error('Multiple users badges in the listing header');
  return { name, displayUsers: counts[0]?.[1] ?? null, ...listingMetrics(visible.slice(0, button), visible), ...listingIdentity(page), githubCandidates: githubCandidates(page) };
}

const sortValue = label => {
  const value = label.replace(/[, +]/g, '');
  const exponent = exponents[value.at(-1)];
  return exponent ? Number(`${value.slice(0, -1)}e${exponent}`) : Number(value);
};

async function fetchPage(url, fetchImpl) {
  const response = await fetchImpl(url + '?hl=en', {
    headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en-US' },
    redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error(`Chrome Web Store HTTP ${response.status}`);
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/html')) throw Error('Expected Chrome Web Store HTML');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let html = '', bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > 2_000_000) throw Error('Chrome Web Store page exceeded 2 MB');
    html += decoder.decode(chunk, { stream: true });
  }
  return html + decoder.decode();
}

export async function collectChromeWebStore(category, { fetchImpl = fetch, token, githubCache = new Map() } = {}) {
  const pages = discoveryPages(category);
  const searchBased = category.searches !== undefined;
  const limit = category.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('Chrome Web Store limit must be an integer from 1 to 100');
  const entries = new Map();
  const discoveredPages = [];
  for (const page of pages) {
    const found = [...discover(await fetchPage(page, fetchImpl))];
    discoveredPages.push(found);
    for (const [id, url] of found) {
      if (!entries.has(id)) entries.set(id, url);
    }
  }
  // Interleave search pages so earlier terms cannot consume the entire listing budget.
  const selected = [];
  const selectedIds = new Set();
  const maxPageLength = Math.max(...discoveredPages.map(page => page.length));
  for (let index = 0; index < maxPageLength && selected.length < limit; index++) {
    for (const page of discoveredPages) {
      const entry = page[index];
      if (!entry || selectedIds.has(entry[0])) continue;
      selectedIds.add(entry[0]);
      selected.push([entry[0], entries.get(entry[0])]);
      if (selected.length === limit) break;
    }
  }
  const items = [];
  const observe = async ([id, url]) => {
    const item = { id: `chrome-web-store:${id}`, name: id, url, displayUsers: null, rank: null };
    try {
      const { githubCandidates, ...listing } = parseListing(await fetchPage(url, fetchImpl));
      Object.assign(item, listing);
      Object.assign(item, await verifiedGithub(githubCandidates, id, {fetchImpl, token, githubCache}));
      if (item.displayUsers === null) item.error = 'The store does not display a users badge';
    } catch (error) {
      item.error = error.message;
    }
    return item;
  };
  for (let i = 0; i < selected.length; i += 4) {
    items.push(...await Promise.all(selected.slice(i, i + 4).map(observe)));
  }
  const ranked = items.filter(item => item.displayUsers !== null);
  if (!ranked.length) throw Error('No Chrome Web Store user counts were available');
  ranked.sort((a, b) => sortValue(b.displayUsers) - sortValue(a.displayUsers) || a.id.localeCompare(b.id));
  let rank = 0, last;
  ranked.forEach((item, i) => {
    const value = sortValue(item.displayUsers);
    if (value !== last) rank = i + 1;
    item.rank = rank;
    last = value;
  });
  return {
    metric: 'displayUsers', snapshotOnly: true,
    ...(searchBased ? { sourceUrls: pages } : { sourceUrl: pages[0] }),
    coverage: {
      scope: searchBased ? 'initial-search-pages' : 'initial-category-page',
      discovered: entries.size, attempted: selected.length,
      ranked: ranked.length, partial: ranked.length < entries.size,
    },
    items: [...ranked, ...items.filter(item => item.rank === null)],
  };
}
