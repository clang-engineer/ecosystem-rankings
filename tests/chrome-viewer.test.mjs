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
      {id:'a',name:'First',url:'https://chromewebstore.google.com/detail/a',displayUsers:'2M',publisher:'Example & Co',description:'Capture <screen>',rating:3.8,displayRatings:'14.6K',updatedAt:'2026-10-11',rank:1,github:{id:'owner/repo',stars:123}},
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
  assert.match(view.innerHTML,/<span title="GitHub Stars">123 ★ GitHub<\/span>/);
  assert.match(view.innerHTML,/>First<\/a><a class="er-github-link" href="https:\/\/github\.com\/owner\/repo"/);
  assert.match(view.innerHTML,/aria-label="First GitHub 저장소"/);
  assert.equal((view.innerHTML.match(/class="er-github-link"/g)||[]).length,1);
  assert.equal((view.innerHTML.match(/href="https:\/\/github\.com\/owner\/repo"/g)||[]).length,1);
  assert.match(view.innerHTML,/★ 3\.8/);
  assert.match(view.innerHTML,/Example &amp; Co/);
  assert.match(view.innerHTML,/Capture &lt;screen&gt;/);
  assert.match(view.innerHTML,/14\.6K ratings/);
  assert.match(view.innerHTML,/Updated 2026-10-11/);
  assert.doesNotMatch(view.innerHTML,/Updated undefined|NaN ratings/);
  assert.match(view.innerHTML,/사용자 수 미확인/);
  assert.doesNotMatch(view.innerHTML,/<option value="monthly"/);
  assert.doesNotMatch(view.innerHTML,/data-project="/);
  const chrome = view.data.categories[0];
  chrome.chromeGrowth = true;
  chrome.items[0].growth = {'7':{users:0,ratings:12},'30':{users:-10000}};
  chrome.items[1].growth = {'7':{users:10000,ratings:-3}};
  view.period='7'; view.render();
  assert.match(view.innerHTML,/최근 7일 사용자 증감순/);
  assert.match(view.innerHTML,/\+10,000/);
  assert.match(view.innerHTML,/평가 \+12/);
  assert.match(view.innerHTML,/평가 -3/);
  assert.ok(view.innerHTML.indexOf('>Second</a>') < view.innerHTML.indexOf('>First</a>'));
  assert.match(view.innerHTML,/이력 집계 중/);
  assert.doesNotMatch(view.innerHTML,/data-period aria-label="랭킹 정렬" disabled/);
  view.period='90'; view.render();
  assert.match(view.innerHTML,/0개 확장 · 최근 90일 사용자 증감순/);
  assert.match(view.innerHTML,/이력 집계 중/);
  view.category='github-test'; view.period='0'; view.render();
  assert.match(view.innerHTML,/42 ★/);
  assert.match(view.innerHTML,/<option value="monthly"/);
  assert.doesNotMatch(view.innerHTML,/data-period aria-label="랭킹 정렬" disabled/);
});
