import test from 'node:test';
import assert from 'node:assert/strict';
import {collectChromeWebStore} from '../src/chrome-web-store.js';

const id='a'.repeat(32);
const store='https://chromewebstore.google.com/detail/tool/'+id;
const html=body=>new Response(body,{headers:{'Content-Type':'text/html'}});
const listing=refs=>'<title>Tool - Chrome Web Store</title>100K users<button>Add to Chrome</button><section><h2><div>Overview</div></h2><p>'+refs+'</p></section><section><h2>Related</h2>https://github.com/unrelated/repo</section>';
async function collect(refs, repos, token='secret') {
  const requests=[];
  const result=await collectChromeWebStore({searches:['test']},{token,fetchImpl:async(url,opts)=>{
    requests.push(url);
    if(url.startsWith('https://chromewebstore.google.com')) {
      assert.equal(opts.headers.Authorization,undefined);
      return url.includes('/search/') ? html('<a href="'+store+'">Tool</a>') : html(listing(refs));
    }
    assert.equal(opts.headers.Authorization,'Bearer '+token);
    assert.equal(opts.redirect,'error');
    const match=url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)(\/readme)?$/);
    assert.ok(match);
    const repo=repos[match[1]];
    if(!repo)return new Response('',{status:404});
    if(match[2])return new Response(repo.readme||'',{status:200});
    return Response.json({full_name:match[1],private:false,stargazers_count:42,homepage:repo.homepage||null});
  }});
  return {item:result.items[0],requests};
}
test('reciprocal links verified from README and unrelated cards excluded',async()=>{
  const {item,requests}=await collect('https://github.com/owner/tool/blob/main/README.md https://github.com/owner/other/issues',{'owner/tool':{readme:'Install: '+store},'owner/other':{readme:'No exact extension ID'}});
  assert.deepEqual(item.github,{id:'owner/tool',stars:42,verifiedBy:'reciprocal-store-link'});
  assert.ok(requests.every(url=>!url.includes('unrelated')));
});
test('homepage verification and ambiguous candidates',async()=>{
  const {item}=await collect('https://github.com/a/tool',{'a/tool':{homepage:store}});
  assert.equal(item.github.id,'a/tool');
  const ambiguous=await collect('https://github.com/a/tool https://github.com/b/tool',{'a/tool':{homepage:store},'b/tool':{readme:store}});
  assert.equal(ambiguous.item.github,undefined);
  assert.equal(ambiguous.item.githubMatchAmbiguous,true);
});
test('a Github URL alone is not evidence and a failed lookup does not remove users',async()=>{
  const {item}=await collect('https://github.com/owner/tool',{'owner/tool':{homepage:'https://example.com',readme:'https://chromewebstore.google.com/detail/'+'b'.repeat(32)}});
  assert.equal(item.github,undefined);
  assert.equal(item.displayUsers,'100K');
  const missing=await collect('https://github.com/owner/missing',{});
  assert.equal(missing.item.github,undefined);
  assert.equal(missing.item.displayUsers,'100K');
});
