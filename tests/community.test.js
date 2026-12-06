import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectCommunity} from '../src/community/collector.js';
test('collects unique repositories and rejects unrelated links', async()=>{
  const dir=await mkdtemp(join(tmpdir(),'community-'));
  const rankings=join(dir,'rankings.json'),output=join(dir,'community.json');
  const items=[{id:'owner/tool',stars:10},{id:'other/tool',stars:1}];
  await writeFile(rankings,JSON.stringify({categories:[{items},{items}]}));
  let calls=0;
  await collectCommunity({rankings,output,limit:1,delay:0,fetchImpl:async()=>{
    calls++;
    return {ok:true,json:async()=>({hits:[
      {objectID:'1',url:'https://github.com/owner/tool',title:'Tool'},
      {objectID:'2',url:'https://github.com/owner/tool-other',title:'Other'}
    ]})};
  }});
  assert.equal(calls,1);
  const data=JSON.parse(await readFile(output,'utf8'));
  assert.deepEqual(data.projects['owner/tool'].posts.map(p=>p.id),['1']);
});
