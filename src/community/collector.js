import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {searchHackerNews} from './hacker-news.js';

export async function collectCommunity({rankings, output, limit = 10, fetchImpl = fetch, delay = 250}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('Invalid category limit');
  const data = JSON.parse(await readFile(rankings, 'utf8'));
  const repos = new Map();
  for (const category of data.categories) {
    for (const item of [...category.items].sort((a,b) => b.stars-a.stars).slice(0,limit)) {
      if (/^[\w.-]+\/[\w.-]+$/.test(item.id)) repos.set(item.id.toLowerCase(), item.id);
    }
  }
  const previous = await readFile(output,'utf8').then(JSON.parse, e => {if(e.code === 'ENOENT') return {projects:{}}; throw e;});
  const projects = {...previous.projects};
  let failures = 0;
  for (const [key, repo] of repos) {
    try {
      const posts = await searchHackerNews(repo, fetchImpl);
      projects[key] = {checkedAt:new Date().toISOString(), posts:[...new Map(posts.map(p=>[p.id,p])).values()]};
    } catch (error) {
      failures++;
      console.warn(repo + ': ' + error.message);
    }
    if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
  }
  if (failures === repos.size && failures) throw Error('All community requests failed');
  await mkdir(dirname(output), {recursive:true});
  await writeFile(output+'.tmp', JSON.stringify({version:1,updatedAt:new Date().toISOString(), failures, projects},null,2)+'\n');
  await rename(output+'.tmp',output);
}
