import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('Chrome snapshots use Users, preserve ties, and hide growth controls', () => {
  let Viewer;
  vm.runInNewContext(readFileSync(new URL('../viewer/element.js', import.meta.url),'utf8'), {
    HTMLElement: class { querySelector(){return null;} querySelectorAll(){return [];} },
    customElements:{get(){return null;},define(_,c){Viewer=c;}},
    console,
  });
  const view = new Viewer();
  view.period='combined';
  view.category='chrome-test';
  view.data={updatedAt:'2026-12-18',periods:[0,7,30],categories:[
    {id:'chrome-test',source:'chrome-web-store',name:'Extensions',updatedAt:'2026-12-17',coverage:{discovered:3,ranked:2},items:[
      {id:'a',name:'First',url:'https://chromewebstore.google.com/detail/a',displayUsers:'2M',rating:3.8,displayRatings:'14.6K',updatedAt:'2026-10-11',rank:1,github:{id:'owner/repo',stars:123}},
      {id:'b',name:'Second',url:'https://chromewebstore.google.com/detail/b',displayUsers:'2M',rank:1},
      {id:'c',name:'Unknown',url:'https://chromewebstore.google.com/detail/c',displayUsers:null,rank:null},
    ]},
    {id:'github-test',source:'github',name:'GitHub',items:[{id:'owner/project',url:'https://github.com/owner/project',stars:42}]}
  ]};
  view.render();
  assert.match(view.innerHTML,/Chrome Web Store · Users/);
  assert.match(view.innerHTML,/data-period aria-label="랭킹 정렬" disabled/);
  assert.equal((view.innerHTML.match(/class="er-rank">01</g)||[]).length,2);
  assert.match(view.innerHTML,/2M/);
  assert.match(view.innerHTML,/123 ★ GitHub/);
  assert.match(view.innerHTML,/★ 3\.8/);
  assert.match(view.innerHTML,/14\.6K ratings/);
  assert.match(view.innerHTML,/Updated 2026-10-11/);
  assert.doesNotMatch(view.innerHTML,/Updated undefined|NaN ratings/);
  assert.match(view.innerHTML,/사용자 수 미확인/);
  assert.doesNotMatch(view.innerHTML,/<option value="monthly"/);
  assert.doesNotMatch(view.innerHTML,/data-project="/);
  view.category='github-test'; view.period='0'; view.render();
  assert.match(view.innerHTML,/42 ★/);
  assert.match(view.innerHTML,/<option value="monthly"/);
  assert.doesNotMatch(view.innerHTML,/data-period aria-label="랭킹 정렬" disabled/);
});
