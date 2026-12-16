// App Store discovery uses public Apple Search/Lookup endpoints, without GitHub credentials.
export async function collectAppStore(category, { fetchImpl = fetch, previousItems = [] } = {}) {
  const country = String(category.country || 'us').toLowerCase();
  if (!/^[a-z]{2}$/.test(country)) throw Error('Invalid App Store country');
  const searches = category.searches || [];
  if (!Array.isArray(searches) || searches.length > 10 || searches.some(q => typeof q !== 'string' || !q.trim())) throw Error('Invalid App Store searches');
  const ids = category.app_ids || [];
  if (!Array.isArray(ids) || ids.some(id => !/^\d+$/.test(String(id)))) throw Error('Invalid App Store IDs');
  if (!searches.length && !ids.length) throw Error('App Store discovery requires searches or app_ids');
  const min = category.min_ratings ?? 0;
  if (!Number.isInteger(min) || min < 0) throw Error('Invalid min_ratings');
  const limit = Math.min(200, Math.max(1, Math.floor(Number(category.limit) || 100)));
  const merged = new Map();
  let last = 0;
  const request = async (endpoint, params) => {
    if (fetchImpl === fetch) {
      await new Promise(resolve => setTimeout(resolve, Math.max(0, 3200 - (Date.now() - last))));
      last = Date.now();
    }
    const response = await fetchImpl('https://itunes.apple.com/' + endpoint + '?' + new URLSearchParams({country, entity:'software', ...params}), {signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw Error('Apple API ' + response.status);
    const data = await response.json();
    if (!Array.isArray(data.results)) throw Error('Invalid Apple API response');
    for (const app of data.results) {
      if (!Number.isSafeInteger(app.trackId) || !Number.isFinite(app.userRatingCount) || app.userRatingCount < 0) continue;
      const id = 'appstore:' + country + ':' + app.trackId;
      merged.set(id, {id, name:app.trackName, description:String(app.description || '').slice(0,500), url:'https://apps.apple.com/' + country + '/app/id' + app.trackId, ratingsCount:app.userRatingCount, rating:app.averageUserRating ?? null, developer:app.artistName ?? null, createdAt:app.releaseDate ?? null, updatedAt:app.currentVersionReleaseDate ?? null, price:app.formattedPrice ?? null});
    }
  };
  for (const term of searches) await request('search',{term,limit:String(limit)});
  const known = [...new Set([...ids.map(String), ...previousItems.map(item => item.id).filter(id => typeof id === 'string' && id.startsWith('appstore:' + country + ':')).map(id => id.split(':')[2])])].filter(id => /^\d+$/.test(id) && !merged.has('appstore:' + country + ':' + id));
  for (let i=0;i<known.length;i+=50) await request('lookup',{id:known.slice(i,i+50).join(',')});
  const exclude = new Set((category.exclude || []).map(String));
  const include = (category.include_patterns || []).map(p => new RegExp(p,'iu'));
  return [...merged.values()].filter(item => item.ratingsCount >= min && !exclude.has(item.id.split(':')[2]) && (!include.length || ids.map(String).includes(item.id.split(':')[2]) || include.some(p => p.test(item.name || '') || p.test(item.description)))).sort((a,b)=>b.ratingsCount-a.ratingsCount || a.id.localeCompare(b.id)).slice(0,limit);
}

export async function collectAppStoreCategory(category, options) {
  return {
    metric: 'ratingsCount', country: category.country || 'us', searches: category.searches || [],
    items: await collectAppStore(category, options),
  };
}
