import test from 'node:test';
import assert from 'node:assert/strict';
import { collectChromeWebStore } from '../src/chrome-web-store.js';

const id = 'a'.repeat(32);
const response = body => new Response(body,{headers:{'Content-Type':'text/html'}});
async function observe(header,details='') {
  const result = await collectChromeWebStore({searches:['test']},{fetchImpl:async url =>
    url.includes('/search/') ? response('<a href="/detail/fixture/'+id+'">Fixture</a>')
      : response('<title>Fixture - Chrome Web Store</title>'+header+'<button>Add to Chrome</button>'+details)});
  return result.items[0];
}
test('reads current header, preserves rounded counts and ISO date',async()=>{
  const item = await observe('<span>3.8</span> Ratings are updated daily and may not reflect the most recent reviews. <span>14.6K ratings</span> <span>2M users</span> Oct 11, 2026 latest update');
  assert.equal(item.rating,3.8);
  assert.equal(item.displayRatings,'14.6K');
  assert.equal(item.updatedAt,'2026-10-11');
  assert.equal(item.displayUsers,'2M');
});
test('reads earlier header and details date',async()=>{
  const item=await observe('4.4 (753 ratings) 200,000 users','Details Version 4.8.2 Updated November 25, 2026');
  assert.equal(item.rating,4.4);
  assert.equal(item.displayRatings,'753');
  assert.equal(item.updatedAt,'2026-11-25');
});
test('missing or invalid fields are null and unrelated body ratings ignored',async()=>{
  const item=await observe('2M users Feb 30, 2026 latest update','Another extension 4.9 (999 ratings)');
  assert.equal(item.rating,null);
  assert.equal(item.displayRatings,null);
  assert.equal(item.updatedAt,null);
});
