const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const number = value => Number(value).toLocaleString();
const shortDate = value => { if (!value) return null; const d = new Date(value); return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear(); };
const recentPush = value => { if (!value) return null; const diff = Date.now() - new Date(value).getTime(); if (!Number.isFinite(diff)) return null; const days = Math.max(0, Math.floor(diff / 86400000)); return days === 0 ? '오늘 Push' : days < 30 ? days + '일 전 Push' : days < 365 ? Math.floor(days / 30) + '개월 전 Push' : Math.floor(days / 365) + '년 전 Push'; };
const compact = value => Number(value).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const monthlyStars = (item, asOf) => {
  const age = Date.parse(item.lastObservedAt || asOf) - Date.parse(item.createdAt);
  return Number.isFinite(age) && age >= 0 && Number.isFinite(item.stars) ? item.stars / Math.max(1, age / 2629800000) : null;
};
const categoryLabel = category => category?.name ?? '';
const groupedOptions = (categories, selected) => {
  const groups = new Map();
  const option = c => `<option value="${escape(c.id)}" ${c.id === selected ? 'selected' : ''}>${escape(categoryLabel(c))}</option>`;
  for (const category of categories) {
    const label = typeof category.group === 'string' ? category.group.trim() : '';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(category);
  }
  return [...groups].map(([label, items]) => label
    ? `<optgroup label="${escape(label)}">${items.map(option).join('')}</optgroup>`
    : items.map(option).join('')).join('');
};
const loadingMarkup = () => {
  const rows = Array.from({ length: 10 }, () => '<div class="er-skeleton-row" aria-hidden="true"><span class="er-skeleton er-skeleton-rank"></span><div class="er-skeleton-info"><span class="er-skeleton er-skeleton-name"></span><span class="er-skeleton er-skeleton-description"></span><span class="er-skeleton er-skeleton-facts"></span></div><span class="er-skeleton er-skeleton-score"></span></div>');
  return [
    '<style>',
    'ecosystem-rankings .er-loading { display:block; border:1px solid var(--main-border-color,#dce0e5); border-radius:14px; overflow:hidden; background:var(--card-bg,transparent); }',
    'ecosystem-rankings .er-loading-toolbar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:.75rem; padding:1rem 1.15rem; border-bottom:1px solid var(--main-border-color,#dce0e5); }',
    'ecosystem-rankings .er-loading-controls { display:flex; gap:.55rem; }',
    'ecosystem-rankings .er-skeleton { display:block; border-radius:6px; background:linear-gradient(90deg,rgba(127,127,127,.12) 25%,rgba(127,127,127,.17) 50%,rgba(127,127,127,.12) 75%); background-size:200% 100%; animation:er-shimmer 2.4s ease-in-out infinite; }',
    'ecosystem-rankings .er-skeleton-title { width:12rem; height:1.15rem; }',
    'ecosystem-rankings .er-skeleton-select { width:7.5rem; height:2rem; border:1px solid rgba(127,127,127,.12); }',
    'ecosystem-rankings .er-skeleton-meta { box-sizing:border-box; height:2.3rem; padding:.6rem 1.15rem; border-bottom:1px solid var(--main-border-color,#dce0e5); }',
    'ecosystem-rankings .er-skeleton-meta::before { content:""; display:block; width:12rem; height:.7rem; border-radius:6px; background:rgba(127,127,127,.14); }',
    'ecosystem-rankings .er-skeleton-row { display:flex; align-items:center; gap:.9rem; padding:.9rem 1.15rem; border-bottom:1px solid var(--main-border-color,#dce0e5); }',
    'ecosystem-rankings .er-skeleton-row:last-child { border-bottom:0; }',
    'ecosystem-rankings .er-skeleton-rank { flex:0 0 2rem; height:.85rem; }',
    'ecosystem-rankings .er-skeleton-info { flex:1; min-width:0; display:grid; gap:.38rem; }',
    'ecosystem-rankings .er-skeleton-name { width:min(13rem,70%); height:.85rem; }',
    'ecosystem-rankings .er-skeleton-description { width:85%; height:.6rem; }',
    'ecosystem-rankings .er-skeleton-facts { width:35%; height:.5rem; }',
    'ecosystem-rankings .er-skeleton-score { flex:0 0 5rem; height:.85rem; }',
    '@keyframes er-shimmer { to { background-position:-200% 0; } }',
    '@media(max-width:640px) { ecosystem-rankings .er-loading-toolbar { align-items:stretch; } ecosystem-rankings .er-loading-controls { width:100%; } ecosystem-rankings .er-skeleton-title { width:9rem; } ecosystem-rankings .er-skeleton-select { width:50%; } ecosystem-rankings .er-skeleton-row { padding:.8rem; gap:.55rem; } ecosystem-rankings .er-skeleton-rank { flex-basis:1.5rem; } }',
    '@media(prefers-reduced-motion:reduce) { ecosystem-rankings .er-skeleton { animation:none; } }',
    '</style>',
    '<div class="er-loading" role="status" aria-live="polite"><span class="visually-hidden">랭킹 데이터를 불러오는 중입니다.</span><div class="er-loading-toolbar" aria-hidden="true"><div><span class="er-skeleton" style="width:8rem;height:.65rem;margin-bottom:.4rem"></span><span class="er-skeleton er-skeleton-title"></span></div><div class="er-loading-controls"><span class="er-skeleton er-skeleton-select"></span><span class="er-skeleton er-skeleton-select"></span></div></div><div class="er-skeleton-meta" aria-hidden="true"></div><div class="er-loading-list" aria-hidden="true">' + rows.join('') + '</div></div>'
  ].join('');
};
class EcosystemRankings extends HTMLElement {
  connectedCallback() {
    this.innerHTML = loadingMarkup();
    this.load();
  }
  async load() {
    const src = this.getAttribute('src');
    if (!src) { this.textContent = 'Missing src attribute'; return; }
    try {
      const response = await fetch(src);
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      this.data = await response.json();
      if (!Array.isArray(this.data.categories)) throw Error('Invalid rankings data');
      this.category = this.data.categories[0]?.id;
      const requested = String(this.getAttribute('default-period') ?? 'combined');
      this.period = ['combined','monthly',...(this.data.periods || [0,7,30]).map(String)].includes(requested) ? requested : 'combined';
      await this.loadCategory(this.category);
      this.render();

    } catch (error) {
      this.innerHTML = '<p role="alert">랭킹 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>';
      console.error('ecosystem-rankings:', error);
    }
  }
  async loadCategory(id) {
    const category = this.data.categories.find(c => c.id === id);
    if (!category || Array.isArray(category.items) || !category.src) return;
    const url = new URL(category.src, new URL(this.getAttribute('src'), document.baseURI));
    url.search = new URL(this.getAttribute('src'), document.baseURI).search;
    const response = await fetch(url);
    if (!response.ok) throw Error('Category HTTP ' + response.status);
    const data = await response.json();
    if (!Array.isArray(data.items)) throw Error('Invalid category data');
    category.items = data.items;
  }
  async loadDetail(tab) {
    const owner = tab === 'Owner';
    if (owner ? this.data.owners : this.community) return;
    const src = this.getAttribute(owner ? 'owners-src' : 'community-src');
    if (!src) return;
    const response = await fetch(src);
    if (!response.ok) throw Error('Detail HTTP ' + response.status);
    const data = await response.json();
    if (owner) this.data.owners = data.owners || {};
    else this.community = data;
  }
  render() {
    const categories = this.data.categories;
    const metric = (label, value) => `<div class="er-metric"><small>${escape(label)}</small><strong>${escape(value)}</strong></div>`;
    const communityInfo = item => {
      const entry = this.community?.projects?.[item.id.toLowerCase()];
      const posts = (entry?.posts || []).filter(p => p.source === 'hacker-news' && /^\d+$/.test(p.id)).sort((a,b) => b.points-a.points).slice(0,5);
      if (!posts.length) return `<div class="er-detail-empty">${entry ? '수집된 관련 토론이 없습니다.' : '아직 커뮤니티 정보가 수집되지 않았습니다.'}</div>`;
      return `<section class="er-detail-section"><h3>Hacker News <small>${number(entry.posts.length)} discussions</small></h3><ul class="er-discussions">${posts.map(p => `<li><a href="https://news.ycombinator.com/item?id=${escape(p.id)}" target="_blank" rel="noopener noreferrer"><span class="er-source-mark" aria-hidden="true">Y</span><span class="er-discussion-body"><strong>${escape(p.title)}</strong><small>▲ ${number(p.points)} · 댓글 ${number(p.comments)} · ${escape(String(p.publishedAt || '').slice(0,10))}</small></span><span aria-hidden="true">↗</span></a></li>`).join('')}</ul></section>`;
    };
    const ownerInfo = item => {
      const owner = this.data.owners?.[item.id.split('/')[0].toLowerCase()];
      if (!owner) return '<div class="er-detail-empty">수집된 Owner 정보가 없습니다.</div>';
      const projects = (owner.projects || []).filter(project => project.id.toLowerCase() !== item.id.toLowerCase()).slice(0,3);
      return `<section class="er-detail-section"><div class="er-owner-profile"><span class="er-profile-mark" aria-hidden="true">${escape((owner.name || owner.login || '?').slice(0,1).toUpperCase())}</span><div><h3>${escape(owner.name || owner.login)}</h3><small>@${escape(owner.login)} · ${escape(owner.type === 'Organization' ? 'Organization' : owner.type === 'User' ? 'Individual' : '')}</small></div><a href="https://github.com/${encodeURIComponent(owner.login)}" target="_blank" rel="noopener noreferrer">Profile ↗</a></div><div class="er-detail-grid">${metric('Followers',Number.isFinite(owner.followers)?number(owner.followers):'—')}${metric('Repositories',Number.isFinite(owner.publicRepos)?number(owner.publicRepos):'—')}${metric('Joined',shortDate(owner.createdAt)||'—')}</div>${projects.length?`<h3>Other repositories</h3><ul class="er-other-repos">${projects.map(p=>`<li><a href="https://github.com/${p.id.split('/').map(encodeURIComponent).join('/')}" target="_blank" rel="noopener noreferrer">${escape(p.id.split('/')[1])}</a><span>${number(p.stars)} ★</span></li>`).join('')}</ul>`:''}</section>`;
    };
    const category = categories.find(c => c.id === this.category) || categories[0];
    const app = category?.source === 'appstore';
    const chrome = category?.source === 'chrome-web-store';
    const unit = app ? 'Ratings' : 'Stars';
    const count = item => app ? item.ratingsCount : item.stars;
    const symbol = app ? ' ratings' : ' ★';
    const monthly = item => monthlyStars({...item, stars:count(item)}, this.data.updatedAt);
    const monthlyLeaders = new Map([...(category?.items || [])].filter(item=>Number.isFinite(monthly(item))).sort((a,b)=>monthly(b)-monthly(a)||a.id.localeCompare(b.id)).slice(0,3).map((item,index)=>[item.id,index+1]));
    const pool = [...(category?.items || [])];
    const byStars = [...pool].sort((a,b)=>count(b)-count(a)||a.id.localeCompare(b.id));
    const byMonthly = [...pool].filter(item=>Number.isFinite(monthly(item))).sort((a,b)=>monthly(b)-monthly(a)||count(b)-count(a)||a.id.localeCompare(b.id));
    const starRanks = new Map(byStars.map((item,i)=>[item.id,i+1]));
    const monthlyRanks = new Map(byMonthly.map((item,i)=>[item.id,i+1]));
    const combined = item => (3*starRanks.get(item.id)+7*(monthlyRanks.get(item.id) ?? pool.length+1))/10;
    const value = item => this.period === 'combined' ? -combined(item) : this.period === 'monthly' ? monthly(item) : this.period === '0' ? count(item) : item.periods?.[this.period];
    const eligible = [...(category?.items || [])].filter(item => this.period === '0' || Number.isFinite(value(item)));
    const fallback = this.period !== '0' && eligible.length === 0 && (category?.items?.length || 0) > 0;
    const score = item => fallback ? count(item) : value(item);
    const items = (fallback ? [...category.items] : eligible).sort((a, b) => score(b) - score(a) || (this.period === 'combined' ? count(b)-count(a) : 0) || a.id.localeCompare(b.id));
    const notice = app ? (this.period === 'combined' ? '누적 30% · 월평균 70%' : fallback ? '이력 집계 중 · 누적 평가 수순' : '') : this.period === 'combined' ? '<span title="분야 내 누적 Stars 순위 30%와 월평균 Stars 순위 70%의 가중평균. 생성일 미확인 항목은 월평균 최하위 다음 순위로 계산합니다.">ⓘ 누적 30% · 월평균 70%</span>' : this.period === 'monthly' ? (fallback ? '<span class="er-pending">생성일 정보 없음 · 누적 Stars순 임시 표시</span>' : '<span title="누적 Stars ÷ 운영 개월 수 (최소 1개월), 수집 기준일 기준">ⓘ 생성 이후 평균</span>') : fallback ? `<span class="er-pending" title="${escape(this.period)}일 전 기록이 없어 누적 Stars순으로 임시 표시합니다. 이력이 쌓이면 자동 전환됩니다." aria-label="${escape(this.period)}일 집계 중. 누적 Stars순 임시 표시">ⓘ ${escape(this.period)}일 집계 중</span>` : '';
    const total = category?.items?.length || 0;
    const rankingBasis = this.period === "combined" ? "종합 순위" : this.period === "0" || fallback ? `누적 ${unit}순` : this.period === "monthly" ? `월평균 ${unit}순` : `최근 ${this.period}일 ${unit} 증가량순`;
    const criteria = app ? `<details class="er-criteria"><summary>검색 기준</summary>${escape(category.country)} App Store · ${escape((category.searches || []).join(' · '))}</details>` : category?.discovery === 'topic'
      ? `<details class="er-criteria"><summary>검색 기준</summary><div class="er-criteria-body"><div><strong>Topic</strong> ${category.topic ? escape(category.topic) : '없음'}</div><div><strong>검색어</strong> ${Array.isArray(category.searches) && category.searches.length ? category.searches.map(q => `<code>${escape(q)}</code>`).join(' · ') : '없음'}</div><div><strong>README 검색</strong> ${Array.isArray(category.readmeSearches) && category.readmeSearches.length ? category.readmeSearches.map(q => `<code>${escape(q)} in:readme</code>`).join(" · ") : "사용 안 함"}</div><div><strong>후보 정렬</strong> ${category.searchSort === 'stars' ? '누적 Stars 내림차순' : '정보 없음'}</div><p>현재 검색 결과와 이전에 발견해 계속 추적 중인 프로젝트가 함께 포함될 수 있습니다.</p></div></details>`
      : category?.discovery === 'curated' ? '<details class="er-criteria"><summary>검색 기준</summary><div class="er-criteria-body">지정된 저장소 목록을 수집합니다.</div></details>' : '';
    const chromePeriod = chrome && category.chromeGrowth && ['7','30','90'].includes(this.period) ? this.period : '0';
    const growth = (item, metric) => item.growth?.[chromePeriod]?.[metric];
    const delta = value => Number.isFinite(value) ? (value > 0 ? '+' : '') + number(value) : '—';
    const chromeItems = chrome ? [...(category.items || [])].sort((a,b) => {
      if (chromePeriod !== '0') {
        const av = growth(a,'users'), bv = growth(b,'users');
        if (Number.isFinite(av) !== Number.isFinite(bv)) return Number.isFinite(av) ? -1 : 1;
        if (Number.isFinite(av) && av !== bv) return bv-av;
      }
      return (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.id.localeCompare(b.id);
    }) : [];
    const chromeRanks = new Map();
    let priorGrowth, growthRank;
    if (chromePeriod !== '0') chromeItems.forEach((item,index) => {
      const value = growth(item,'users');
      if (!Number.isFinite(value)) return;
      if (value !== priorGrowth) growthRank = index+1;
      chromeRanks.set(item.id,growthRank);
      priorGrowth = value;
    });
    const chromeRank = item => chromePeriod === '0' ? item.rank : chromeRanks.get(item.id);
    const chromeBasis = chromePeriod === '0' ? '사용자 수순' : `최근 ${chromePeriod}일 사용자 증감순`;
    const chromeOptions = [0, ...(category?.chromeGrowth ? [7,30,90] : [])].map(id => `<option value="${id}" ${String(id) === chromePeriod ? 'selected' : ''}>${id === 0 ? '사용자 수' : '최근 '+id+'일'}</option>`).join('');
    const chromeGithubLink = item => {
      const id = item.github?.id;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id) || id.split('/').some(part => part === '.' || part === '..')) return '';
      return `<a class="er-github-link" href="https://github.com/${escape(id.split('/').map(encodeURIComponent).join('/'))}" target="_blank" rel="noopener noreferrer" aria-label="${escape(item.name)} GitHub 저장소" title="GitHub: ${escape(id)}"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 6v-3.9a3.4 3.4 0 0 0-.94-2.63c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 19 4.7 5.07 5.07 0 0 0 18.91 1S17.73.65 15 2.48a13.38 13.38 0 0 0-7 0C5.27.65 4.09 1 4.09 1A5.07 5.07 0 0 0 4 4.7a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.4 3.4 0 0 0 8 18.1V22"/></svg></a>`;
    };
    const chromeList = chromeItems.length ? `<ol class="er-list">${chromeItems.map(item => `<li class="er-item"><span class="er-rank">${chromeRank(item) == null ? '—' : String(chromeRank(item)).padStart(2,'0')}</span><div class="er-info"><a href="${escape(item.url)}" target="_blank" rel="noopener noreferrer">${escape(item.name)}</a>${chromeGithubLink(item)}${item.description ? `<div class="er-desc">${escape(item.description)}</div>` : ''}<div class="er-facts">${item.publisher ? `<span title="스토어 게시자">${escape(item.publisher)}</span>` : ''}${Number.isFinite(item.rating) ? `<span title="Chrome Web Store 평점">★ ${escape(item.rating.toFixed(1))}</span>` : ''}${item.displayRatings != null ? `<span title="스토어 표시 평가 수">${escape(item.displayRatings)} ratings</span>` : ''}${chromePeriod !== '0' ? `<span title="스토어 표시 평가 수의 순증감">평가 ${delta(growth(item,'ratings'))}</span>` : ''}${/^\d{4}-\d{2}-\d{2}$/.test(item.updatedAt || '') ? `<span title="스토어 마지막 업데이트">Updated ${escape(item.updatedAt)}</span>` : ''}${item.github && Number.isFinite(item.github.stars) ? `<span title="GitHub Stars">${number(item.github.stars)} ★ GitHub</span>` : ''}</div></div><span class="er-score">${chromePeriod === '0' ? `<span>${escape(item.displayUsers ?? '—')}</span><small>${item.displayUsers == null ? '사용자 수 미확인' : 'users'}</small>` : `<span>${delta(growth(item,'users'))}</span><small>${Number.isFinite(growth(item,'users')) ? 'users 순증감' : '이력 집계 중'}</small><small>현재 ${escape(item.displayUsers ?? '—')}</small>`}</span></li>`).join('')}</ol>` : '<p class="er-empty" role="status">아직 Chrome Web Store 수집 데이터가 없습니다.</p>';
    const list = chrome ? chromeList : !category
      ? '<p>등록된 분야가 없습니다.</p>'
      : !items.length
        ? `<p class="er-empty" role="status">${total === 0 ? '현재 수집 기준을 충족하는 프로젝트가 없습니다.' : '이 기간의 기록을 수집하고 있습니다. 데이터가 쌓이면 순위가 표시됩니다.'}</p>`
        : `<ol class="er-list">${items.map((item, i) => `<li class="er-item"><span class="er-rank">${String(i + 1).padStart(2, "0")}</span><div class="er-info"><a href="${escape(item.url)}" target="_blank" rel="noopener noreferrer">${escape(app ? item.name : item.id)}</a><button type="button" class="er-detail-trigger" aria-haspopup="dialog" data-project="${escape(item.id)}" aria-label="${escape(item.id)} 상세 분석" title="프로젝트 상세 분석"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19v-6M12 19V5M19 19V9"/></svg></button><div class="er-desc">${escape(item.description)}</div><div class="er-facts">${item.stale ? `<span title="마지막 확인: ${escape(item.lastObservedAt ? String(item.lastObservedAt).slice(0,10) : '날짜 미확인')}">이전 수집값</span>` : ''}${app && item.developer ? `<span>${escape(item.developer)}</span>` : ''}${app && Number.isFinite(item.rating) ? `<span>평점 ${number(item.rating)}/5</span>` : ''}${item.language ? `<span>${escape(item.language)}</span>` : ''}${Number.isFinite(item.forks) ? `<span title="Forks">⑂ ${compact(item.forks)}</span>` : ''}${shortDate(item.createdAt) ? `<span title="생성 연도">생성 ${shortDate(item.createdAt)}</span>` : ''}${this.period !== "monthly" && Number.isFinite(monthly(item)) ? `<span class="${monthlyLeaders.has(item.id) ? 'er-monthly-leader' : ''}" title="생성 이후 월평균 ${unit}${monthlyLeaders.has(item.id)?' · 분야 내 '+monthlyLeaders.get(item.id)+'위':''}">${app ? 'Ratings' : '★'} ${number(Math.round(monthly(item)))}/mo${monthlyLeaders.has(item.id)?' <svg class="er-growth-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 11 4-4 3 3 5-6m-4 0h4v4"/></svg>':''}</span>` : ""}${recentPush(item.pushedAt) ? `<span title="마지막 Push">${escape(recentPush(item.pushedAt))}</span>` : ''}</div></div><span class="er-score">${this.period === 'combined' || this.period === '0' || fallback ? `<span>${number(count(item))}${symbol}</span>${this.period === 'combined' ? `<small>누적 ${starRanks.get(item.id)}위 · 월평균 ${monthlyRanks.get(item.id) ?? '—'}${monthlyRanks.has(item.id)?'위':''}</small>` : ''}` : this.period === "monthly" ? `<span>${number(Math.round(score(item)))}</span><small>${unit} / 월</small><small>누적 ${number(count(item))}${symbol}</small>` : `<span>${score(item)>0?"+":""}${number(score(item))} <small class="er-inline-period">(${escape(this.period)}일)</small></span><small>누적 ${number(count(item))}${symbol}</small>`}</span></li>`).join('')}</ol>`;
    this.innerHTML = `<style>
      ecosystem-rankings { display:block; color:var(--text-color,inherit); --er-border:var(--main-border-color,#dce0e5); --er-muted:var(--text-muted-color,#747b86); }
      ecosystem-rankings .er-shell { border:1px solid var(--er-border); border-radius:14px; overflow:hidden; background:var(--card-bg,transparent); }
      ecosystem-rankings .er-toolbar { padding:1rem 1.15rem; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:1rem; border-bottom:1px solid var(--er-border); }
      ecosystem-rankings .er-eyebrow { font-size:.69rem; font-weight:700; letter-spacing:.11em; text-transform:uppercase; color:var(--er-muted); }
      ecosystem-rankings .er-heading { font-size:1.05rem; font-weight:700; margin:.15rem 0 0; }
      ecosystem-rankings .er-controls { display:flex; gap:.55rem; flex-wrap:wrap; align-items:center; }
      ecosystem-rankings label { display:flex; align-items:center; gap:.45rem; font-size:.78rem; color:var(--er-muted); margin:0; white-space:nowrap; min-width:0; }
      ecosystem-rankings select { max-width:100%; padding:.45rem 1.7rem .45rem .65rem; border:1px solid var(--er-border); border-radius:7px; background:var(--main-bg,var(--card-bg,#fff)); color:var(--text-color,inherit); font-size:.84rem; }
      ecosystem-rankings select:focus-visible { outline:2px solid var(--link-color,#448aff); outline-offset:2px; }
      ecosystem-rankings .er-pending { color:var(--er-muted); cursor:help; white-space:nowrap; }
      ecosystem-rankings .er-meta { display:flex; flex-wrap:wrap; align-items:center; gap:.35rem .75rem; padding:.6rem 1.15rem; font-size:.75rem; color:var(--er-muted); border-bottom:1px solid var(--er-border); }\n      ecosystem-rankings .er-meta .er-criteria { margin-left:auto; flex-shrink:0; }
      ecosystem-rankings .er-list { padding:0; margin:0; list-style:none; }
      ecosystem-rankings .er-item { display:flex; gap:.9rem; align-items:center; padding:.9rem 1.15rem; border-bottom:1px solid var(--er-border); }
      ecosystem-rankings .er-item:last-child { border-bottom:0; }
      ecosystem-rankings .er-rank { flex:0 0 2rem; font-variant-numeric:tabular-nums; color:var(--er-muted); font-weight:650; font-size:.82rem; }
      ecosystem-rankings .er-info { flex:1; min-width:0; overflow-wrap:anywhere; }
      ecosystem-rankings .er-info a { font-weight:650; font-size:.94rem; text-decoration:none; }
      ecosystem-rankings .er-desc { font-size:.8rem; color:var(--er-muted); margin-top:.17rem; line-height:1.45; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
      ecosystem-rankings .er-facts { display:flex; flex-wrap:wrap; gap:.2rem .65rem; margin-top:.3rem; font-size:.71rem; color:var(--er-muted); }\n      ecosystem-rankings .er-owner { margin-top:.3rem; font-size:.71rem; color:var(--er-muted); overflow-wrap:anywhere; }
      ecosystem-rankings .er-owner summary { cursor:pointer; }
      ecosystem-rankings .er-facts span { white-space:nowrap; }
      ecosystem-rankings .er-facts .er-monthly-leader { color:inherit; font-weight:inherit; }\n      ecosystem-rankings .er-growth-icon { color:#559b78; vertical-align:-1px; }\n      ecosystem-rankings .er-score { text-align:right; white-space:nowrap; font-weight:700; font-size:.95rem; font-variant-numeric:tabular-nums; }
      ecosystem-rankings .er-score small { display:block; font-size:.7rem; color:var(--er-muted); font-weight:400; }\n      ecosystem-rankings .er-score .er-inline-period { display:inline; font-size:.72rem; }
      ecosystem-rankings .er-empty { padding:2.5rem 1rem; text-align:center; color:var(--er-muted); }
      ecosystem-rankings .er-criteria { position:relative; font-size:.75rem; color:var(--er-muted); }\n      ecosystem-rankings .er-criteria summary { cursor:pointer; width:max-content; font-weight:600; color:var(--text-color,inherit); }\n      ecosystem-rankings .er-criteria-body { position:absolute; z-index:10; right:0; top:calc(100% + .45rem); width:min(28rem,80vw); max-height:65vh; overflow:auto; background:var(--card-bg,var(--main-bg,#fff)); color:var(--text-color,inherit); border:1px solid var(--er-border); border-radius:8px; box-shadow:0 5px 18px rgba(0,0,0,.12); padding:.75rem 1rem; line-height:1.8; overflow-wrap:anywhere; }\n      ecosystem-rankings .er-criteria-body strong { margin-right:.5rem; }\n      ecosystem-rankings .er-criteria-body code { font-size:.75rem; white-space:normal; }\n      ecosystem-rankings .er-criteria-body p { margin:.4rem 0 0; }\n      ecosystem-rankings .er-footer { display:flex; justify-content:space-between; gap:1rem; flex-wrap:wrap; padding:.7rem 1.15rem; border-top:1px solid var(--er-border); font-size:.73rem; color:var(--er-muted); }
      ecosystem-rankings .er-info .er-github-link { display:inline-flex; align-items:center; justify-content:center; vertical-align:middle; width:30px; height:30px; margin-inline-start:.3rem; border-radius:6px; color:var(--er-muted); }
      ecosystem-rankings .er-info .er-github-link:hover, ecosystem-rankings .er-info .er-github-link:focus-visible { color:var(--link-color,#448aff); background:color-mix(in srgb,currentColor 9%,transparent); }
      ecosystem-rankings .er-detail-trigger { display:inline-flex; align-items:center; justify-content:center; vertical-align:middle; width:30px; height:30px; margin-inline-start:.35rem; border:0; border-radius:6px; background:transparent; color:var(--er-muted); cursor:pointer; padding:0; }
      ecosystem-rankings .er-detail-trigger:hover, ecosystem-rankings .er-detail-trigger:focus-visible { color:var(--link-color,#448aff); background:color-mix(in srgb,currentColor 9%,transparent); }
      ecosystem-rankings .er-project-dialog { box-sizing:border-box; width:min(42rem,calc(100% - 2rem)); max-height:85vh; max-height:85dvh; overflow:auto; overscroll-behavior:contain; padding:1.4rem 1.5rem; border:1px solid var(--er-border); border-radius:1rem; background:var(--main-bg,Canvas); color:var(--text-color,CanvasText); box-shadow:0 1.5rem 5rem rgb(0 0 0 / 28%); }
      ecosystem-rankings .er-project-dialog * { box-sizing:border-box; }
      ecosystem-rankings .er-project-dialog button:focus-visible { outline:2px solid var(--link-color,#448aff); outline-offset:2px; }
      ecosystem-rankings .er-dialog-description { color:var(--er-muted); font-size:.9rem; margin:.65rem 0 1.2rem; overflow-wrap:anywhere; }
      ecosystem-rankings .er-dialog-footer { border-top:1px solid var(--er-border); padding-top:1rem; margin:1rem 0 0; font-size:.85rem; }
      ecosystem-rankings .er-detail-meta { color:var(--er-muted); font-size:.8rem; margin:.5rem 0 1rem; }
      ecosystem-rankings .er-history { display:grid; gap:.55rem; font-size:.85rem; }
      ecosystem-rankings .er-history div { padding:.55rem 0; border-bottom:1px solid var(--er-border); }
      ecosystem-rankings .er-project-dialog::backdrop { background:rgba(0,0,0,.55); }
      ecosystem-rankings .er-dialog-header { display:flex; justify-content:space-between; align-items:center; gap:1rem; font-size:1.2rem; }
      ecosystem-rankings .er-project-dialog button { background:transparent; color:inherit; border:1px solid var(--er-border); border-radius:6px; padding:.5rem .75rem; cursor:pointer; }
      ecosystem-rankings .er-dialog-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.6rem; }
      ecosystem-rankings .er-dialog-metrics strong { display:block; font-size:1.25rem; }
      ecosystem-rankings .er-dialog-tabs { display:flex; gap:clamp(.5rem,3vw,1.5rem); margin:1.2rem 0 1rem; border-bottom:1px solid var(--er-border); }
      ecosystem-rankings .er-dialog-tabs button { border:0; border-bottom:2px solid transparent; border-radius:0; padding:.65rem .15rem; color:var(--er-muted); font-size:.85rem; min-height:44px; }
      ecosystem-rankings .er-dialog-header small { display:block; font-size:.65rem; letter-spacing:.12em; color:var(--er-muted); }
      ecosystem-rankings .er-dialog-header strong { display:block; overflow-wrap:anywhere; }
      ecosystem-rankings .er-project-dialog .er-dialog-close { display:inline-flex; align-items:center; justify-content:center; align-self:flex-start; flex-shrink:0; width:40px; height:40px; padding:0; border:0; border-radius:6px; background:transparent; color:var(--er-muted); }
      ecosystem-rankings .er-project-dialog .er-dialog-close:hover { color:var(--text-color,inherit); background:color-mix(in srgb,currentColor 9%,transparent); }
      ecosystem-rankings .er-dialog-metrics { padding:1rem 0; border-block:1px solid var(--er-border); }
      ecosystem-rankings .er-dialog-metrics span { font-size:.78rem; color:var(--er-muted); }
      ecosystem-rankings .er-dialog-metrics strong { color:var(--text-color,inherit); font-variant-numeric:tabular-nums; }
      ecosystem-rankings .er-detail-section h3 { font-size:.95rem; margin:0 0 .75rem; }
      ecosystem-rankings .er-detail-section ul { list-style:none; padding:0; margin:.5rem 0; }
      ecosystem-rankings .er-detail-section li { padding:.75rem 0; border-bottom:1px solid var(--er-border); }
      ecosystem-rankings .er-detail-section li div { font-size:.75rem; color:var(--er-muted); margin-top:.25rem; }
      ecosystem-rankings .er-dialog-tabs [aria-pressed="true"] { border-bottom-color:var(--link-color,#448aff); color:var(--text-color,inherit); font-weight:700; }
      ecosystem-rankings .er-dialog-panel { min-height:16rem; overflow-wrap:anywhere; }
      ecosystem-rankings .er-dialog-header strong { font-size:1.65rem; line-height:1.25; }
      ecosystem-rankings .er-dialog-metrics { background:color-mix(in srgb,var(--er-muted) 7%,transparent); border:0; border-radius:10px; padding:.9rem; }
      ecosystem-rankings .er-metric { min-width:0; }
      ecosystem-rankings .er-metric small { display:block; color:var(--er-muted); font-size:.73rem; margin-bottom:.3rem; }
      ecosystem-rankings .er-metric strong { display:block; font-size:clamp(.9rem,2.8vw,1.35rem); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
      ecosystem-rankings .er-detail-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.6rem; margin:0 0 1.5rem; }
      ecosystem-rankings .er-detail-grid .er-metric { border:1px solid var(--er-border); border-radius:8px; padding:.8rem; }
      ecosystem-rankings .er-repo-facts { margin:0; }
      ecosystem-rankings .er-repo-facts div,ecosystem-rankings .er-other-repos li { display:flex; justify-content:space-between; gap:1rem; padding:.65rem 0; border-bottom:1px solid var(--er-border); font-size:.85rem; }
      ecosystem-rankings .er-repo-facts dt { color:var(--er-muted); font-weight:400; }
      ecosystem-rankings .er-repo-facts dd { margin:0; text-align:right; }
      ecosystem-rankings .er-owner-profile { display:flex; align-items:center; gap:.8rem; margin-bottom:1.2rem; }
      ecosystem-rankings .er-owner-profile h3 { margin:0; font-size:1.1rem; }
      ecosystem-rankings .er-owner-profile small { color:var(--er-muted); }
      ecosystem-rankings .er-owner-profile a { margin-left:auto; font-size:.8rem; }
      ecosystem-rankings .er-profile-mark,ecosystem-rankings .er-source-mark { display:grid; place-items:center; flex-shrink:0; width:42px; height:42px; border-radius:10px; background:color-mix(in srgb,var(--er-muted) 12%,transparent); font-weight:700; }
      ecosystem-rankings .er-source-mark { width:32px; height:32px; color:#d65b16; }
      ecosystem-rankings .er-discussions a { display:flex; align-items:flex-start; gap:.75rem; text-decoration:none; }
      ecosystem-rankings .er-discussion-body { flex:1; min-width:0; }
      ecosystem-rankings .er-discussion-body strong { display:block; font-size:.9rem; }
      ecosystem-rankings .er-discussion-body small { display:block; color:var(--er-muted); font-size:.73rem; margin-top:.35rem; }
      ecosystem-rankings .er-detail-section h3 small { font-weight:400; color:var(--er-muted); margin-left:.4rem; }
      ecosystem-rankings .er-detail-empty { padding:3rem 1rem; text-align:center; color:var(--er-muted); font-size:.85rem; }
      @media(max-width:640px) { ecosystem-rankings .er-project-dialog { width:calc(100% - 1rem); max-height:94dvh; padding:1rem; } }
      @media(max-width:640px) { ecosystem-rankings .er-toolbar { align-items:stretch; } ecosystem-rankings .er-controls { width:100%; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:.5rem; } ecosystem-rankings label { width:100%; min-width:0; gap:.3rem; } ecosystem-rankings select { width:100%; min-width:0; flex:1; } ecosystem-rankings .er-meta { gap:.4rem .7rem; } ecosystem-rankings .er-meta .er-criteria { margin-left:0; } ecosystem-rankings .er-item { padding:.8rem; gap:.55rem; } ecosystem-rankings .er-rank { flex-basis:1.5rem; } }
    </style><div class="er-shell"><div class="er-toolbar"><div><div class="er-eyebrow">ECOSYSTEM / RANKINGS</div><div class="er-heading">Discover by ecosystem</div></div><div class="er-controls"><label>분야 <select data-category aria-label="랭킹 분야">${groupedOptions(categories, category?.id)}</select></label><label>정렬 <select data-period aria-label="랭킹 정렬" ${chrome && !category.chromeGrowth ? 'disabled' : ''}>${chrome ? chromeOptions : `${(this.data.periods || [0,7,30]).map(id => `<option value="${id}" ${String(id) === this.period ? 'selected' : ''} >${id === 0 ? '누적 '+unit : id === 7 ? '주간 (7일)' : id === 30 ? '월간 (30일)' : id === 90 ? '분기 (90일)' : id + '일'}</option>`).join('')}<option value="monthly" ${this.period==='monthly'?'selected':''}>월평균 ${unit}</option><option value="combined" ${this.period==='combined'?'selected':''}>종합 순위</option>`}</select></label></div></div><div class="er-meta"><span>${chrome ? `${chromePeriod === '0' ? (category.coverage?.ranked ?? chromeItems.filter(i=>i.rank != null).length) : chromeRanks.size}개 확장 · ${chromeBasis}` : `${total}개 프로젝트 · ${rankingBasis}`}</span>${chrome ? `<span>검색 결과 내 순위 · 표시값 기준${chromePeriod === '0' ? '' : ' · 동일 날짜 이력 비교'}</span><details class="er-criteria"><summary>검색 기준</summary><div class="er-criteria-body">${escape((category.searches || []).join(" · "))}<div>발견 ${number(category.coverage?.discovered ?? 0)} · 확인 ${number(category.coverage?.ranked ?? 0)} · 전체 스토어 순위 아님</div></div></details>` : notice+criteria}</div>${list}<div class="er-footer"><span>${chrome ? 'Chrome Web Store · Users' : app ? 'App Store ('+escape(category.country)+') · Ratings' : 'GitHub Stars'} · discovery ranking</span><span>Updated ${escape((chrome ? category.updatedAt : this.data.updatedAt) ? new Date(chrome ? category.updatedAt : this.data.updatedAt).toLocaleDateString("ko-KR") : "—")}</span></div></div>`;
    this.querySelectorAll('[data-project]').forEach(button => button.addEventListener('click', () => {
      const item = items.find(i => i.id === button.dataset.project);
      if (!item) return;
      const dialog = document.createElement('dialog');
      dialog.className = 'er-project-dialog';
      dialog.setAttribute('aria-label', item.id);
      dialog.innerHTML = `<form method="dialog" class="er-dialog-header"><div><small>${escape(item.id.split('/')[0])} /</small><strong>${escape(item.id.split('/').slice(1).join('/'))}</strong></div><button aria-label="닫기" class="er-dialog-close"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></form><p class="er-dialog-description">${escape(item.description || '')}</p><div class="er-dialog-metrics">${metric('Stars',number(item.stars))}${metric('Forks',Number.isFinite(item.forks)?number(item.forks):'—')}${metric('Last push',item.pushedAt?String(item.pushedAt).slice(0,10):'—')}</div><div class="er-dialog-tabs" role="group" aria-label="상세 정보">${['Overview','Owner','Community'].map(t=>`<button type="button" data-tab="${t}">${t}</button>`).join('')}</div><div class="er-dialog-panel"></div><p class="er-dialog-footer"><a href="https://github.com/${item.id.split('/').map(encodeURIComponent).join('/')}" target="_blank" rel="noopener noreferrer">GitHub Repository ↗</a></p>`;
      if (app) {
        dialog.innerHTML = `<form method="dialog" class="er-dialog-header"><strong>${escape(item.name)}</strong><button aria-label="닫기">×</button></form><p>${escape(item.description)}</p><div class="er-dialog-metrics">${metric('Ratings',number(count(item)))}${metric('Rating',item.rating ?? '—')}${metric('Developer',item.developer ?? '—')}</div><div class="er-dialog-panel">${metric('Updated',item.updatedAt?.slice(0,10) || '—')}${metric('Price',item.price || '—')}${Object.entries(item.periods || {}).map(([days,v])=>metric(days+'일',Number.isFinite(v)?number(v):'집계 중')).join('')}</div><p><a href="${escape(item.url)}" target="_blank" rel="noopener noreferrer">App Store</a></p>`;
        this.append(dialog);
        dialog.addEventListener('close',()=>{dialog.remove();button.focus();},{once:true});
        if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open','');
        return;
      }
      this.append(dialog);
      const panel = dialog.querySelector('.er-dialog-panel');
      const overview = () => `<section class="er-detail-section"><h3>Star growth</h3><div class="er-detail-grid">${metric("월평균 Stars",Number.isFinite(monthly(item))?number(Math.round(monthly(item))):"—")}</div><div class="er-detail-grid">${Object.entries(item.periods || {}).filter(([days])=>Number(days)>0).map(([days,delta])=>metric(days+'일',Number.isFinite(delta)?(delta>0?'+':'')+number(delta):'집계 중')).join('') || '<p>수집 이력 없음</p>'}</div><h3>Repository</h3><dl class="er-repo-facts">${[['Language',item.language],['Created',shortDate(item.createdAt)],['Last push',item.pushedAt?String(item.pushedAt).slice(0,10):null],['Category',category.name]].map(([label,value])=>`<div><dt>${escape(label)}</dt><dd>${escape(value||'—')}</dd></div>`).join('')}</dl></section>`;
      let tabRequest = 0;
      const selectTab = async tab => {
        const request = ++tabRequest;
        dialog.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
        if (tab === 'Owner' || tab === 'Community') {
          panel.textContent = '불러오는 중…';
          try { await this.loadDetail(tab); }
          catch (error) { if (request === tabRequest && panel.isConnected) panel.textContent = '정보를 불러오지 못했습니다. 탭을 다시 선택해 주세요.'; return; }
          if (request !== tabRequest || !panel.isConnected) return;
        }
        panel.innerHTML = tab==='Owner' ? ownerInfo(item) || '<p>Owner 정보 없음</p>' : tab==='Community' ? communityInfo(item) || '<p>수집된 토론 없음 또는 미수집</p>' : overview();
      };
      dialog.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>selectTab(b.dataset.tab)));
      dialog.addEventListener('close',()=>{dialog.remove();button.focus();},{once:true});
      selectTab('Overview');
      if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    }));
    this.querySelector('[data-category]')?.addEventListener('change', async event => { const id = event.target.value; this.category = id; try { await this.loadCategory(id); if (this.category === id) this.render(); } catch (error) { console.error(error); if (this.category === id) { this.category = this.data.categories.find(c => Array.isArray(c.items))?.id; this.render(); } } });
    this.querySelector('[data-period]')?.addEventListener('change', event => { this.period = event.target.value; this.render(); });
  }
}
if (!customElements.get('ecosystem-rankings')) customElements.define('ecosystem-rankings', EcosystemRankings);
