import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { collect } from '../src/collector.js';

const searchResult = (items, total_count = items.length) => ({ items, total_count, incomplete_results: false });

test('collects GitHub topic data and computes week/month only with history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ ecosystems: [{ id: 'test', name: 'Test', group: ' Tools ', source: 'github', topic: 'terminal-file-manager', limit: 2 }] }));
  await writeFile(history, JSON.stringify([{id:'owner/tool',date:'2026-11-14',stars:10},{id:'owner/tool',date:'2026-10-22',stars:3}]));
  const fetchImpl = async () => ({ ok:true, json:async()=>searchResult([{full_name:'owner/tool',name:'tool',description:'example',html_url:'https://github.com/owner/tool',archived:false,fork:false,stargazers_count:20}]) });
  await collect({config,output,history,now:new Date('2026-11-21T00:00:00Z'),fetchImpl});
  const data=JSON.parse(await readFile(output,'utf8'));
  assert.equal(data.categories[0].group, 'Tools');
  assert.equal(data.categories[0].items[0].periods['7'],10);
  assert.equal(data.categories[0].items[0].periods['30'],17);
});

test('merges explicit repositories, deduplicates topic results, and sorts by stars', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ ecosystems: [{ id: 'files', name: 'Files', source: 'github', topic: 'terminal-file-manager', repositories: ['owner/popular','owner/existing'] }] }));
  const requests = [];
  const makeRepo = (name, stars) => ({ full_name: name, name: name.split('/')[1], html_url: 'https://github.com/'+name, description: '', archived:false,fork:false,stargazers_count: stars });
  const fetchImpl = async url => {
    if (url.includes('/users/')) return { ok: false };
    requests.push(url);
    const body = url.includes('/search/repositories') ? searchResult([makeRepo('owner/existing', 5)]) : makeRepo('owner/popular', 100);
    return { ok: true, json: async () => body };
  };
  await collect({ config, output, history, fetchImpl, now: new Date('2026-11-21T00:00:00Z') });
  const data = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(data.categories[0].items.map(x=>x.id), ['owner/popular','owner/existing']);
  assert.equal(requests.length, 2);
});

test('reads YAML periods and emits configured default', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.yml'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, 'viewer:\n  default_period: 7\nperiods: [7, 30, 0]\necosystems:\n  - id: test\n    name: Test\n    source: github\n    repositories:\n      - owner/tool\n');
  const fetchImpl = async () => ({ ok:true, json:async()=>({full_name:'owner/tool',name:'tool',description:'',html_url:'https://github.com/owner/tool',archived:false,fork:false,stargazers_count:20}) });
  await collect({config,output,history,now:new Date('2026-11-21T00:00:00Z'),fetchImpl});
  const data = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(Object.hasOwn(data.categories[0], 'group'), false);
  assert.deepEqual(data.periods, [7,30,0]);
  assert.equal(data.defaultPeriod, 7);
  assert.equal(data.categories[0].items[0].periods['7'], null);
});

test('curated mode skips topic search and exclude removes configured repositories', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ ecosystems: [{ id: 'test', name: 'Test', source: 'github', discovery: 'curated', topic: 'some-topic', repositories: ['owner/keep', 'owner/drop'], exclude: ['OWNER/DROP'] }] }));
  const requests = [];
  const fetchImpl = async url => {
    if (url.includes('/users/')) return { ok: false };
    requests.push(url);
    const name = url.split('/repos/')[1];
    return { ok:true, json:async()=>({full_name:name,name:name.split('/')[1],description:'',html_url:'https://github.com/'+name,archived:false,fork:false,stargazers_count:10}) };
  };
  await collect({config,output,history,now:new Date('2026-11-21T00:00:00Z'),fetchImpl});
  const data = JSON.parse(await readFile(output,'utf8'));
  assert.deepEqual(data.categories[0].items.map(item=>item.id), ['owner/keep']);
  assert.equal(data.categories[0].discovery, 'curated');
  assert.equal(requests.length, 2);
  assert.ok(requests.every(url => url.includes('/repos/')));
});

test('automatic discovery combines topic and search queries without duplicates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ ecosystems: [{ id:'tmux', name:'tmux', source:'github', discovery:'topic', topic:'tmux-plugin', searches:['tmux plugin in:name,description'], repositories:['owner/known'], exclude:['owner/unrelated'] }] }));
  const requests = [];
  const repo = (name, stars) => ({ full_name:name, name:name.split('/')[1], description:'', html_url:'https://github.com/'+name, archived:false,fork:false,stargazers_count:stars });
  const fetchImpl = async url => {
    if (url.includes('/users/')) return { ok: false };
    requests.push(url);
    const data = url.includes('topic%3Atmux-plugin') ? searchResult([repo('owner/topic',20),repo('owner/unrelated',99)])
      : url.includes('/search/repositories') ? searchResult([repo('owner/topic',20),repo('owner/discovered',30)])
      : repo('owner/known',40);
    return {ok:true,json:async()=>data};
  };
  await collect({config,output,history,fetchImpl,now:new Date('2026-11-21T00:00:00Z')});
  const data = JSON.parse(await readFile(output,'utf8'));
  assert.deepEqual(data.categories[0].items.map(x=>x.id), ['owner/known','owner/discovered','owner/topic']);
  assert.deepEqual(data.categories[0].searches, ['tmux plugin in:name,description']);
  assert.equal(data.categories[0].searchSort, 'stars');
  assert.equal(data.categories[0].topic, 'tmux-plugin');
  assert.equal(requests.length,3);
});

test('retains a previously discovered repository when it falls out of search results', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ ecosystems: [{ id:'tools', name:'Tools', source:'github', topic:'terminal-tool' }] }));
  const repo = (id, stars) => ({ full_name:id, name:id.split('/')[1], html_url:'https://github.com/'+id, description:'', archived:false,fork:false,stargazers_count:stars });
  await writeFile(output, JSON.stringify({ categories:[{id:'tools',items:[{id:'owner/old',stars:10}]}] }));
  await writeFile(history, JSON.stringify([{id:'owner/old',date:'2026-11-14',stars:10}]));
  const requests = [];
  const fetchImpl = async url => {
    if (url.includes('/users/')) return { ok: false };
    requests.push(url);
    return { ok:true, json:async()=>url.includes('/search/') ? searchResult([repo('owner/new',30)]) : repo('owner/old',15) };
  };
  await collect({config,output,history,fetchImpl,now:new Date('2026-11-21T00:00:00Z')});
  const data=JSON.parse(await readFile(output,'utf8'));
  assert.deepEqual(data.categories[0].items.map(x=>x.id), ['owner/new','owner/old']);
  assert.equal(data.categories[0].items[1].periods['7'],5);
  assert.ok(requests.some(url=>url.endsWith('/repos/owner/old')));
});

test('ignores an empty existing rankings file on first collection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config=join(dir,'ecosystems.json'), output=join(dir,'rankings.json'), history=join(dir,'history.json');
  await writeFile(config,JSON.stringify({ecosystems:[{id:'tools',name:'Tools',source:'github',topic:'terminal-tool'}]}));
  await writeFile(output,'');
  const fetchImpl=async()=>({ok:true,json:async()=>searchResult([])});
  await collect({config,output,history,fetchImpl,now:new Date('2026-11-21T00:00:00Z')});
  assert.equal(JSON.parse(await readFile(output,'utf8')).categories.length,1);
});

test('README candidates are not rejected by global keyword blacklists', async () => {
  const dir=await mkdtemp(join(tmpdir(),'ecosystem-rankings-'));
  const config=join(dir,'ecosystems.json'),output=join(dir,'rankings.json'),history=join(dir,'history.json');
  await writeFile(config,JSON.stringify({ecosystems:[{id:'mux',name:'Multiplexers',source:'github',topic:'terminal-multiplexer',readme_searches:['terminal multiplexer'],limit:10}]}));
  const repo=id=>({full_name:id,name:id.split('/')[1],html_url:'https://github.com/'+id,description:'',archived:false,fork:false,stargazers_count:20});
  const fetchImpl=async url=>{
    if(url.includes('/search/') && new URL(url).searchParams.get('q').includes('in:readme'))return {ok:true,json:async()=>searchResult([repo('org/tool'),repo('org/plugin'),repo('org/list')])};
    if(url.includes('/search/'))return {ok:true,json:async()=>searchResult([])};
    const readme=url.includes('org/tool')?'# Tool\nTool is a terminal multiplexer for interactive sessions.':url.includes('org/plugin')?'# Plugin\nA terminal multiplexer plugin for status lines.':'# List\nA list of useful command-line tools including a terminal multiplexer.';
    return {ok:true,text:async()=>readme};
  };
  await collect({config,output,history,fetchImpl,now:new Date('2026-11-21T00:00:00Z')});
  const data=JSON.parse(await readFile(output,'utf8'));
  assert.deepEqual(data.categories[0].items.map(x=>x.id),['org/list','org/plugin','org/tool']);
  assert.equal(data.categories[0].readmeStats.candidates,3);
  assert.equal(data.categories[0].readmeStats.accepted,3);
});

test('collects optional GitHub repository metadata without extra requests', async () => {
  const dir=await mkdtemp(join(tmpdir(),'ecosystem-rankings-'));
  const config=join(dir,'ecosystems.json'),output=join(dir,'rankings.json'),history=join(dir,'history.json');
  await writeFile(config,JSON.stringify({ecosystems:[{id:'tools',name:'Tools',source:'github',topic:'terminal-tool'}]}));
  let calls=0;
  const fetchImpl = async url => {
    if (url.includes('/users/')) return { ok: false };
    calls++;
    return { ok: true, json: async () => searchResult([{
      full_name: 'owner/tool', name: 'tool', html_url: 'https://github.com/owner/tool',
      archived:false,fork:false,stargazers_count: 42, forks_count: 8, created_at: '2020-01-01T00:00:00Z',
      pushed_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-21T00:00:00Z',
      language: 'Rust', license: { spdx_id: 'MIT' }, topics: ['terminal-tool'],
      homepage: 'https://example.org'
    }]) };
  };
  await collect({config,output,history,fetchImpl,now:new Date('2026-11-21T00:00:00Z')});
  const item=JSON.parse(await readFile(output,'utf8')).categories[0].items[0];
  assert.equal(item.forks,8);
  assert.equal(item.language,'Rust');
  assert.equal(item.license,'MIT');
  assert.equal(item.createdAt,'2020-01-01T00:00:00Z');
  assert.equal(item.pushedAt,'2026-11-20T00:00:00Z');
  assert.deepEqual(item.topics,['terminal-tool']);
  assert.equal(item.homepage,'https://example.org');
  assert.equal(calls,1);
});

test('minimum Stars filters both search and retained candidates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ecosystems:[{id:'test',name:'Test',source:'github',topic:'terminal-tool',limit:100,min_stars:100}]}));
  const urls = [];
  const fetchImpl = async url => {
    urls.push(url);
    return {ok:true,json:async()=>searchResult([
      {full_name:'owner/popular',name:'popular',html_url:'https://github.com/owner/popular',archived:false,fork:false,stargazers_count:120},
      {full_name:'owner/small',name:'small',html_url:'https://github.com/owner/small',archived:false,fork:false,stargazers_count:12}
    ])};
  };
  await collect({config,output,history,fetchImpl,now:new Date('2026-11-21T00:00:00Z')});
  const category=JSON.parse(await readFile(output,'utf8')).categories[0];
  assert.deepEqual(category.items.map(item=>item.id),['owner/popular']);
  assert.equal(category.minStars,100);
  assert.ok(urls.some(url=>decodeURIComponent(url).includes('stars:>=100')));
});

test('metadata exclusions filter search, explicit and retained repositories before recording snapshots', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ ecosystems: [{
    id: 'themes', name: 'Themes', source: 'github', topic: 'theme',
    repositories: ['owner/awesome-themes'], exclude_patterns: ['^awesome-', '\\btheme generator\\b']
  }] }));
  const repo = (name, description) => ({
    full_name: 'owner/' + name, name, description, archived:false,fork:false,stargazers_count: 500
  });
  await writeFile(output, JSON.stringify({ categories: [{ id: 'themes', items: [{ id: 'owner/old-tool' }] }] }));
  const fetchImpl = async url => {
    const data = url.includes('/search/')
      ? searchResult([repo('theme', 'A color theme'), repo('tool', 'A Theme Generator')])
      : url.endsWith('/old-tool') ? repo('old-tool', 'A theme generator') : repo('awesome-themes', '');
    return { ok: true, json: async () => data };
  };
  await collect({ config, output, history, fetchImpl });
  const data = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(data.categories[0].items.map(item => item.id), ['owner/theme']);
  assert.deepEqual(JSON.parse(await readFile(history, 'utf8')).map(row => row.id), ['owner/theme']);
});

test('rejects invalid metadata exclusion patterns before searching', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ ecosystems: [{
    id: 'themes', name: 'Themes', source: 'github', topic: 'theme', exclude_patterns: ['[']
  }] }));
  await assert.rejects(collect({ config, output, history, fetchImpl: () => assert.fail('unexpected request') }), /Invalid exclude_patterns for themes/);
});


test('paginates discovery and stops on a short page', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecosystem-rankings-'));
  const config = join(dir, 'ecosystems.json'), output = join(dir, 'rankings.json'), history = join(dir, 'history.json');
  await writeFile(config, JSON.stringify({ecosystems:[{id:'test',name:'Test',source:'github',topic:'colorscheme',limit:300}]}));
  const pages = [];
  const fetchImpl = async url => {
    if (!url.includes('/search/repositories')) return {ok:false};
    const params = new URL(url).searchParams;
    const page = Number(params.get('page') || 1);
    pages.push(page);
    assert.equal(params.get('per_page'), '100');
    const items = Array.from({length:page === 1 ? 100 : 25}, (_,i) => {
      const name = 'theme-' + ((page-1)*100+i);
      return {full_name:'owner/'+name,name,archived:false,fork:false,stargazers_count:1000-i};
    });
    return {ok:true,json:async()=>searchResult(items, 125)};
  };
  await collect({config,output,history,fetchImpl});
  const data = JSON.parse(await readFile(output,'utf8'));
  assert.deepEqual(pages,[1,2]);
  assert.equal(data.categories[0].items.length,125);
});
