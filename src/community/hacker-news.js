export async function searchHackerNews(repo, fetchImpl = fetch) {
  const url = new URL('https://hn.algolia.com/api/v1/search');
  url.search = new URLSearchParams({query: 'github.com/' + repo, tags: 'story', hitsPerPage: '30'}).toString();
  const response = await fetchImpl(url.toString(), {signal: AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('HN HTTP ' + response.status);
  const {hits} = await response.json();
  const target = repo.toLowerCase();
  return hits.filter(hit => {
    try {
      const u = new URL(hit.url);
      const path = u.pathname.replace(/^\//, '').replace(/\.git\/?$/, '').replace(/\/$/, '').toLowerCase();
      return u.hostname === 'github.com' && (path === target || path.startsWith(target + '/'));
    } catch { return false; }
  }).map(hit => ({source:'hacker-news', id:String(hit.objectID), title:hit.title, url:'https://news.ycombinator.com/item?id=' + hit.objectID, publishedAt:hit.created_at, points:hit.points ?? 0, comments:hit.num_comments ?? 0}));
}
