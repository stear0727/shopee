// Tomatopick 選物：公開購物頁。商品來自 /api/shop（酷澎每日特價與各分類熱銷），結帳一律到酷澎。
// 1. 幫你挑：三題問答 → 依分類、預算、到貨速度挑出三件，並說明原因
// 2. 今日特價迴轉台  3. 分類／搜尋／篩選的商品牆  4. 商品詳情與購物清單（只存在本機）
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Number(n || 0).toLocaleString('zh-TW');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const ms = (t) => (reduce.matches ? 0 : t);

const CATS = [
  ['gold', '每日特價'], ['1002', '美妝'], ['1004', '食品'], ['1005', '廚具'], ['1006', '生活用品'], ['1007', '居家裝飾'],
  ['1008', '家電數位'], ['1003', '母嬰'], ['1001', '童裝'], ['1011', '玩具嗜好'], ['1013', '寵物用品'], ['1014', '保健食品'],
  ['1009', '運動休閒'], ['1015', '服飾'], ['1010', '書籍影音'], ['1012', '文具辦公'],
];
const CAT_NAME = Object.fromEntries(CATS);
const BEST_IDS = new Set(CATS.slice(1).map((c) => c[0]));
const M_RE = /^(gold|\d{4}|[he]\d{1,12})$/;

/* ---------- 熱門分類、熱門活動 ---------- */
const meta = { hotcats: [], events: [] };
const metaLoads = {};
function loadMeta(k) {
  metaLoads[k] ||= fetch(`/api/shop?m=${k}`).then((r) => r.json()).then((j) => {
    if (!j?.ok) throw new Error(j?.error || '讀不到');
    meta[k] = (k === 'hotcats' ? j.cats : j.events) || [];
    return meta[k];
  }).catch((e) => { delete metaLoads[k]; throw e; });
  return metaLoads[k];
}
const nameOf = (m) => CAT_NAME[m] || (m[0] === 'h' && meta.hotcats.find((c) => 'h' + c.id === m)?.name) || (m[0] === 'e' && meta.events.find((e) => 'e' + e.id === m)?.name) || '';
const titleOf = (m) => (m === 'gold' ? '每日特價' : BEST_IDS.has(m) ? `${CAT_NAME[m]}熱銷排行` : m[0] === 'h' ? `熱門分類：${nameOf(m)}` : `活動：${nameOf(m)}`);
const mmdd = (s) => (s ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : '');

/* ---------- 資料 ---------- */
const loads = new Map();
const byId = new Map();
let lastAt = 0;
function load(m) {
  if (!loads.has(m)) {
    const p = fetch(`/api/shop?m=${encodeURIComponent(m)}`)
      .then(async (r) => {
        let j; try { j = await r.json(); } catch { j = null; }
        if (!r.ok || !j?.ok) throw new Error(j?.error || '商品暫時讀不到，請稍後再試');
        lastAt = Math.max(lastAt, j.at || 0); stamp();
        return j.list.map((x, k) => {
          const old = byId.get(x.id);
          const it = old || { ...x, m, rank: k + 1, total: j.list.length };
          if (!old) byId.set(x.id, it);
          return it;
        });
      })
      .catch((e) => { loads.delete(m); throw e; });
    loads.set(m, p);
  }
  return loads.get(m);
}
const loadMany = async (list) => {
  const rs = await Promise.allSettled(list.map(load));
  const ok = rs.filter((r) => r.status === 'fulfilled').flatMap((r) => r.value);
  if (!ok.length) throw rs.find((r) => r.status === 'rejected')?.reason || new Error('商品暫時讀不到，請稍後再試');
  const seen = new Set();
  return ok.filter((x) => !seen.has(x.id) && seen.add(x.id));
};
function stamp() {
  if (!lastAt) return;
  const d = new Date(lastAt);
  $('#stamp').textContent = `商品資料更新於 ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}。`;
}

/* ---------- 共用片段 ---------- */
const tier = (p) => (p >= 1000 ? 3 : p >= 300 ? 2 : 1);
const tagsHtml = (x) => {
  const t = [];
  if (x.rocket) t.push('<li class="rocket">火箭速配</li>');
  if (x.free) t.push('<li>免運</li>');
  if (x.first) t.push(`<li class="first">首購 $${money(x.first)}</li>`);
  return t.length ? `<ul class="tags">${t.join('')}</ul>` : '';
};
const priceHtml = (x, cls = '') => `<span class="price ${cls}"><small>$</small>${money(x.price)}</span>`;
// 每件商品都標註「點我看更便宜」
const cheapHtml = (cls = '') => `<span class="cheap ${cls}">點我看更便宜</span>`;
const goLink = (x, label = '點我看更便宜', cls = 'btn go') => `<a class="${cls}" href="${esc(x.url)}" target="_blank" rel="sponsored nofollow noopener">${label}</a>`;
function swap(fn) {
  if (document.startViewTransition && !reduce.matches) document.startViewTransition(fn);
  else fn();
}

/* ---------- 商品詳情 ---------- */
async function openDetail(id) {
  const x = byId.get(id); if (!x) return;
  const d = $('#detail');
  $('#detailIn').innerHTML = `<div class="drawer-top"><span class="d-cat">${esc(nameOf(x.m) || x.cat || '')}${x.rank && BEST_IDS.has(x.m) ? `熱銷第 ${x.rank} 名` : x.m[0] === 'h' ? ` 熱門分類第 ${x.rank} 名` : ''}</span><button class="x" type="button" data-close aria-label="關閉">✕</button></div>
    <img class="d-img" src="${esc(x.img)}" alt="">
    <h2 class="d-name" id="dName">${esc(x.name)}</h2>
    <div class="d-pr">${priceHtml(x, 'd-price')}${cheapHtml()}</div>
    ${tagsHtml(x)}
    <div class="d-act">${goLink(x)}</div>
    <div class="d-more" id="dMore"></div>`;
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  try {
    if (!M_RE.test(x.m)) return;   // 酷澎搜尋結果沒有同類清單
    const same = (await load(x.m)).filter((y) => y.id !== x.id);
    const near = same.sort((a, b) => Math.abs(a.price - x.price) - Math.abs(b.price - x.price)).slice(0, 3);
    if (near.length && d.open) $('#dMore').innerHTML = `<h3>價格差不多的同類商品</h3><ul>${near.map((y) => `<li><button type="button" data-open="${esc(y.id)}"><img src="${esc(y.img)}" alt="" loading="lazy">${priceHtml(y)}<span class="sr">${esc(y.name)}</span></button></li>`).join('')}</ul>`;
  } catch {}
}

/* ---------- 商品牆 ---------- */
const view = { src: ['gold'], title: '每日特價', q: '', budget: null, rocket: false, sort: 'rank' };
function catsBar() {
  const btn = (id, n) => `<button class="cat" type="button" data-cat="${id}" aria-pressed="${!view.q && view.src.length === 1 && view.src[0] === id}">${esc(n)}</button>`;
  // 分組各一列：電腦上自動換行全部看得到，手機上每列各自左右滑
  const row = (label, html) => `<div class="cat-row" role="group" aria-label="${label}"><span class="cat-g" aria-hidden="true">${label}</span><div class="cat-pills">${html}</div></div>`;
  $('#cats').innerHTML = row('特價', btn('gold', '每日特價'))
    + row('熱銷排行', CATS.slice(1).map(([id, n]) => btn(id, n)).join(''))
    + (meta.hotcats.length ? row('熱門分類', meta.hotcats.slice(0, 20).map((c) => btn('h' + c.id, c.name)).join('')) : '');
}
function chips() {
  const c = [];
  if (view.q) c.push(`<span class="chip">搜尋：${esc(view.q)}<button type="button" data-clear="q" aria-label="清除搜尋">✕</button></span>`);
  if (view.budget) c.push(`<span class="chip">${esc(view.budget.t)}<button type="button" data-clear="budget" aria-label="清除預算條件">✕</button></span>`);
  $('#chips').innerHTML = c.join('');
}
const cardHtml = (x) => `<li class="card">
  <button class="open" type="button" data-open="${esc(x.id)}"><span class="sr">看商品詳情：${esc(x.name)}</span></button>
  ${cheapHtml('corner')}
  <img src="${esc(x.img)}" alt="" loading="lazy" width="256" height="256">
  <p class="name">${esc(x.name)}</p>
  ${tagsHtml(x)}
  <div class="card-foot">${priceHtml(x)}<a class="add" href="${esc(x.url)}" target="_blank" rel="sponsored nofollow noopener" aria-label="看商品頁：${esc(x.name.slice(0, 60))}（開新分頁）">+</a></div>
</li>`;
// 到酷澎搜尋（網站清單裡找不到時）：同一個關鍵字在這個分頁只問一次
const cpSearches = new Map();
function cpSearch(q) {
  const k = q.toLowerCase();
  if (!cpSearches.has(k)) {
    cpSearches.set(k, fetch(`/api/shop?m=search&q=${encodeURIComponent(q)}`).then(async (r) => {
      let j; try { j = await r.json(); } catch { j = null; }
      if (!r.ok || !j?.ok) throw new Error(j?.error || '搜尋暫時沒有回應，請稍後再試');
      return j.list.map((x, n) => { const it = byId.get(x.id) || { ...x, m: 'search', rank: n + 1, total: j.list.length }; byId.set(x.id, it); return it; });
    }).catch((e) => { cpSearches.delete(k); throw e; }));
  }
  return cpSearches.get(k);
}
let gridTicket = 0;
async function renderGrid(scroll) {
  const t = ++gridTicket;
  catsBar(); chips();
  $('#listTitle').textContent = view.q ? `搜尋「${view.q}」` : view.title;
  const ev = !view.q && view.src.length === 1 && view.src[0][0] === 'e' && meta.events.find((e) => 'e' + e.id === view.src[0]);
  $('#evBar').innerHTML = ev ? `<p>${ev.end ? `活動到 ${esc(mmdd(ev.end))}。` : ''}精選活動好物，想看更多可以逛完整活動。</p>${goLink(ev, '逛完整活動')}` : '';
  $('#evBar').hidden = !ev;
  const grid = $('#grid');
  if (!grid.children.length || view.q) grid.innerHTML = `<li class="msg">${view.q ? '正在所有分類裡搜尋…' : '商品上架中…'}</li>`;
  let list;
  try { list = await loadMany(view.q ? CATS.map((c) => c[0]) : view.src); }
  catch (e) {
    if (t !== gridTicket) return;
    grid.innerHTML = `<li class="msg">${esc(e.message)}<br><button class="btn ghost" type="button" data-retry>重新整理商品</button></li>`; $('#listN').textContent = ''; return;
  }
  if (t !== gridTicket) return;
  if (view.q) {
    const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
    list = list.filter((x) => words.every((w) => x.name.toLowerCase().includes(w) || (x.cat || '').toLowerCase().includes(w)));
    // 網站的熱銷清單裡沒有：直接到酷澎搜尋
    if (!list.length) {
      grid.innerHTML = `<li class="msg">正在幫你找「${esc(view.q)}」…</li>`;
      try { list = await cpSearch(view.q); }
      catch (e) {
        if (t !== gridTicket) return;
        grid.innerHTML = `<li class="msg">${esc(e.message)}<br><button class="btn ghost" type="button" data-retry>再找一次</button></li>`; $('#listN').textContent = ''; return;
      }
      if (t !== gridTicket) return;
    }
  }
  if (view.budget) list = list.filter((x) => x.price >= view.budget.lo && x.price < view.budget.hi);
  if (view.rocket) list = list.filter((x) => x.rocket);
  if (view.sort === 'asc') list = [...list].sort((a, b) => a.price - b.price);
  else if (view.sort === 'desc') list = [...list].sort((a, b) => b.price - a.price);
  else if (view.src.length > 1 || view.q) list = [...list].sort((a, b) => a.rank / a.total - b.rank / b.total);
  swap(() => {
    $('#listN').textContent = `${list.length} 件`;
    grid.innerHTML = list.length ? list.map(cardHtml).join('')
      : `<li class="msg">${view.q ? `找不到「${esc(view.q)}」。換個說法，或拿掉一些條件再找一次。` : '沒有符合條件的商品。拿掉一些條件再看看。'}</li>`;
  });
  if (scroll) $('.shop').scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth', block: 'start' });
  syncUrl();
}
function syncUrl() {
  const u = new URL(location.href);
  u.searchParams.delete('c'); u.searchParams.delete('q');
  if (view.q) u.searchParams.set('q', view.q);
  else if (view.src.length === 1 && view.src[0] !== 'gold') u.searchParams.set('c', view.src[0]);
  history.replaceState(null, '', u);
}

/* ---------- 迴轉台 ---------- */
async function renderBelt() {
  const tr = $('#beltTrack');
  try {
    const list = (await load('gold')).slice(0, 24);
    if (!list.length) { $('.belt-sec').hidden = true; return; }
    const plate = (x, dup) => `<li><button class="plate t${tier(x.price)}" type="button" data-open="${esc(x.id)}"${dup ? ' tabindex="-1" aria-hidden="true"' : ''}>
      <span class="plate-in">${cheapHtml('plate-cheap')}<img src="${esc(x.img)}" alt="" loading="lazy"><span class="tag">$${money(x.price)}</span></span><span class="sr">${esc(x.name)}，$${money(x.price)}</span></button></li>`;
    tr.innerHTML = list.map((x) => plate(x, false)).join('') + list.map((x) => plate(x, true)).join('');
    tr.style.setProperty('--dur', `${list.length * 4.5}s`);
  } catch { $('.belt-sec').hidden = true; }
}

/* ---------- 酷澎熱門活動 ---------- */
// 輪播：一次一個活動，每 5 秒換下一個；滑鼠移上去、鍵盤選到、按暫停或系統設定減少動態時不自動換
const car = { i: 0, n: 0, timer: 0, hold: false, paused: false };
function carGo(i, user) {
  if (!car.n) return;
  car.i = (i + car.n) % car.n;
  $('#evList').style.transform = `translateX(${-car.i * 100}%)`;
  [...$('#evList').children].forEach((li, k) => { li.inert = k !== car.i; li.setAttribute('aria-label', `第 ${k + 1} 個，共 ${car.n} 個`); });
  [...$('#evDots').children].forEach((d, k) => d.setAttribute('aria-current', k === car.i));
  if (user) carTick();
}
function carTick() {
  clearInterval(car.timer);
  if (car.n > 1 && !car.paused && !car.hold && !reduce.matches) car.timer = setInterval(() => { if (!document.hidden) carGo(car.i + 1); }, 5000);
}
async function renderEvents() {
  const sec = $('.events'), ul = $('#evList');
  try {
    const evs = await loadMeta('events');
    if (!evs.length) { sec.hidden = true; return; }
    ul.innerHTML = evs.map((e, k) => `<li class="ev t${k % 3}" aria-roledescription="投影片">
      <button class="ev-open" type="button" data-ev="${esc(e.id)}">
        <span class="ev-pic">${e.banner ? `<img src="${esc(e.banner)}" alt="" loading="lazy">` : `<span class="ev-noimg" aria-hidden="true">🎉</span>`}</span>
        <span class="ev-txt">
          <span class="ev-name">${esc(e.name)}</span>
          <span class="ev-meta">${[e.end && e.end < '2040' ? `活動到 ${mmdd(e.end)}` : '', e.count ? `${money(e.count)} 件商品` : ''].filter(Boolean).join('，')}</span>
          <span class="ev-see">看活動商品</span>
        </span>
      </button>
      ${goLink(e, '逛活動', 'ev-go')}
    </li>`).join('');
    car.n = evs.length;
    $('#evDots').innerHTML = evs.map((e, k) => `<button type="button" data-dot="${k}" aria-label="第 ${k + 1} 個活動：${esc(e.name)}"></button>`).join('');
    $('.ev-ctl').hidden = car.n < 2;
    sec.hidden = false;
    carGo(0); carTick();
  } catch { sec.hidden = true; }
}
(() => {
  const c = $('#evCar');
  $('#evPrev').addEventListener('click', () => carGo(car.i - 1, true));
  $('#evNext').addEventListener('click', () => carGo(car.i + 1, true));
  $('#evDots').addEventListener('click', (e) => { const d = e.target.closest('[data-dot]'); if (d) carGo(Number(d.dataset.dot), true); });
  $('#evPause').addEventListener('click', (e) => {
    car.paused = !car.paused; e.currentTarget.setAttribute('aria-pressed', car.paused); e.currentTarget.textContent = car.paused ? '繼續輪播' : '暫停輪播'; carTick();
  });
  const hold = (v) => { car.hold = v; carTick(); };
  c.addEventListener('mouseenter', () => hold(true)); c.addEventListener('mouseleave', () => hold(false));
  c.addEventListener('focusin', () => hold(true)); c.addEventListener('focusout', () => hold(false));
  // 手機左右滑
  let x0 = null;
  c.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
  let swiped = false;
  c.addEventListener('pointerup', (e) => { if (x0 == null) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) > 40) { swiped = true; carGo(car.i + (dx < 0 ? 1 : -1), true); } });
  // 滑動後緊接著的那一下點擊不算（避免滑一下就開了活動）
  c.addEventListener('click', (e) => { if (swiped) { swiped = false; e.preventDefault(); e.stopPropagation(); } }, true);
})();

/* ---------- 幫你挑：番茄人格測驗、生活卡片左右滑 ---------- */
// 兩個遊戲共用：每個選項／卡片對應分類加權（w）與推薦原因（why）；結果＝加權高的分類裡挑三件。全部在瀏覽器算，不用等 AI。
const PERSONAS = [
  { k: 'chef', n: '廚房小當家番茄', ic: '🍳', d: '喜歡自己動手煮，好用的鍋具和保鮮收納最能打動你。', m: ['1005', '1004'] },
  { k: 'tidy', n: '居家整理控番茄', ic: '🧽', d: '家裡乾淨整齊才住得舒服，清潔和收納小物是你的好朋友。', m: ['1006', '1007'] },
  { k: 'pet', n: '毛孩奴番茄', ic: '🐾', d: '毛孩開心你就開心，好吃的零食和好用的用品永遠不嫌多。', m: ['1013'] },
  { k: 'parent', n: '超人爸媽番茄', ic: '🍼', d: '生活圍著小朋友轉，實用的母嬰用品和玩具最懂你。', m: ['1003', '1001', '1011'] },
  { k: 'night', n: '熬夜戰士番茄', ic: '🌙', d: '常常忙到很晚，需要補給品和讓工作更順手的小幫手。', m: ['1014', '1012'] },
  { k: 'out', n: '出門派番茄', ic: '👟', d: '待不住家裡，運動和穿搭用品讓你出門更有型。', m: ['1009', '1015'] },
  { k: 'glow', n: '自我寵愛番茄', ic: '💄', d: '對自己好一點很重要，保養和美妝就是你的小確幸。', m: ['1002'] },
  { k: 'cozy', n: '宅宅享受番茄', ic: '🎮', d: '下班就是要好好放鬆，追劇、零食和小家電一樣都不能少。', m: ['1008', '1010', '1004'] },
];
// 性別的分類權重：男生多推家電數位、運動，美妝少推；女生多推美妝、服飾、居家裝飾
const SEX_W = { m: { 1008: 3, 1009: 3, 1015: 1, 1002: -2 }, f: { 1002: 3, 1015: 2, 1007: 1 } };
const QUIZ = [
  { t: '下班後你比較常？', o: [
    { ic: '🛋️', t: '窩在家', w: { 1007: 2, 1010: 1, 1008: 1, 1004: 1 }, why: '下班喜歡窩在家' },
    { ic: '🚶', t: '出門走走', w: { 1009: 2, 1015: 2 }, why: '下班喜歡出門走走' }] },
  { t: '早餐通常？', o: [
    { ic: '🍳', t: '自己弄', w: { 1005: 3, 1004: 1 }, why: '早餐習慣自己弄' },
    { ic: '🥪', t: '外面買', w: { 1004: 1, 1008: 1 }, why: '早餐常在外面買' }] },
  { t: '週末比較想？', o: [
    { ic: '🧽', t: '大掃除整理家裡', w: { 1006: 3, 1007: 1 }, why: '週末喜歡整理家裡' },
    { ic: '😴', t: '睡到自然醒', w: { 1007: 1, 1010: 1, 1002: 1 }, why: '週末想好好休息' }] },
  { t: '家裡還有誰？', o: [
    { ic: '🐶', t: '毛孩', w: { 1013: 4 }, why: '家裡有毛孩' },
    { ic: '👶', t: '小朋友', w: { 1003: 3, 1001: 2, 1011: 2 }, why: '家裡有小朋友' },
    { ic: '🙋', t: '就我自己', w: { 1002: 2, 1008: 1 }, why: '一個人住' }] },
  { t: '最近的狀態？', o: [
    { ic: '🌙', t: '常熬夜趕工', w: { 1014: 3, 1012: 2 }, why: '最近常熬夜' },
    { ic: '☀️', t: '作息正常', w: { 1009: 1, 1002: 2 }, why: '作息正常想多照顧自己' }] },
  { t: '買東西你比較在意？', o: [
    { ic: '🚀', t: '越快到越好', sp: 'fast' },
    { ic: '🏷️', t: '便宜就好', sp: 'cheap' }] },
];
// 三款遊戲最後都問預算：推薦只挑預算內的商品（不夠三件才放寬，並標「稍微超出預算」）
const BUDGET = { t: '預算大概多少？', o: [
  { ic: '🪙', t: '300 以內', bd: { lo: 0, hi: 300, t: '300 元以內' } },
  { ic: '💵', t: '300–1000', bd: { lo: 300, hi: 1000, t: '300–1000 元' } },
  { ic: '💰', t: '1000–3000', bd: { lo: 1000, hi: 3000, t: '1000–3000 元' } },
  { ic: '✨', t: '不設限', bd: null }] };
QUIZ.push(BUDGET);
// 性別題：加分類權重，並避開明顯是另一個性別用的商品（商品名稱有「男士」「女用」這類字）
const SEX_ME = { t: '先告訴番茄，你是？', o: [
  { ic: '👨', t: '男生', sex: 'm', w: SEX_W.m },
  { ic: '👩', t: '女生', sex: 'f', w: SEX_W.f },
  { ic: '🙂', t: '不想說', sex: '' }] };
QUIZ.unshift(SEX_ME);
const SEX_SW = { ...SEX_ME, t: '卡片滑完了！你是？' };
// 送禮小幫手（預設玩法）：to＝收禮的人、g＝禮物名稱、vibe＝送禮風格；毛孩只推寵物用品，也跳過「對方喜歡什麼」
const GIFT = [
  { t: '要送給誰？', o: [
    { ic: '💑', t: '另一半', to: '另一半', w: { 1002: 2, 1008: 2, 1015: 2, 1007: 1 }, why: '適合送另一半' },
    { ic: '👵', t: '爸媽長輩', to: '爸媽長輩', w: { 1014: 4, 1008: 2, 1006: 1, 1005: 1 }, why: '適合送爸媽長輩' },
    { ic: '🧑‍🤝‍🧑', t: '朋友同事', to: '朋友同事', w: { 1004: 2, 1007: 2, 1012: 2, 1002: 1 }, why: '適合送朋友同事' },
    { ic: '🧸', t: '小朋友', to: '小朋友', w: { 1011: 5, 1001: 3, 1003: 2 }, why: '適合送小朋友' },
    { ic: '🐶', t: '毛孩', to: '毛孩', pet: true, w: { 1013: 10 }, why: '毛孩會喜歡' }] },
  { t: '對方是？', skip: (a) => a[0]?.pet, o: [
    { ic: '👨', t: '男生', sex: 'm', w: SEX_W.m },
    { ic: '👩', t: '女生', sex: 'f', w: SEX_W.f },
    { ic: '🎁', t: '都可以', sex: '' }] },
  { t: '對方平常喜歡？', skip: (a) => a[0]?.pet, o: [
    { ic: '🍳', t: '下廚', w: { 1005: 3, 1004: 1 }, why: '對方喜歡下廚' },
    { ic: '💄', t: '打扮保養', w: { 1002: 3, 1015: 1 }, why: '對方喜歡打扮保養' },
    { ic: '🛋️', t: '宅在家', w: { 1008: 2, 1010: 2, 1004: 1 }, why: '對方喜歡宅在家' },
    { ic: '🏃', t: '運動出門', w: { 1009: 3, 1015: 1 }, why: '對方喜歡運動' },
    { ic: '💼', t: '忙工作', w: { 1012: 2, 1014: 2, 1008: 1 }, why: '對方工作很忙' }] },
  { t: '什麼場合？', o: [
    { ic: '🎂', t: '生日', g: '生日禮物', w: {} },
    { ic: '🎄', t: '聖誕交換禮物', g: '聖誕交換禮物', w: { 1007: 2, 1004: 1, 1011: 1 }, why: '交換禮物人氣款' },
    { ic: '🙏', t: '謝謝對方', g: '謝禮', w: { 1004: 2, 1014: 1 }, why: '當謝禮很得體' },
    { ic: '💝', t: '紀念日', g: '紀念日禮物', w: { 1002: 1, 1007: 1 }, why: '紀念日送剛好' },
    { ic: '🍼', t: '彌月新生兒', g: '彌月禮', w: { 1003: 4, 1001: 2 }, why: '彌月送禮好選擇' }] },
  BUDGET,
  { t: '想送什麼感覺？', o: [
    { ic: '🧰', t: '實用派', vibe: '實用派', w: { 1006: 2, 1005: 1, 1008: 1 }, why: '實用又用得到' },
    { ic: '🧸', t: '療癒派', vibe: '療癒派', w: { 1007: 2, 1004: 1, 1010: 1 }, why: '收到會很療癒' },
    { ic: '🎉', t: '驚喜派', vibe: '驚喜派', w: { 1011: 1, 1008: 2, 1002: 1 }, why: '拆開會有驚喜' }] },
];
const CARDS = [
  { ic: '🍳', t: '最近常自己煮飯', k: '煮飯', w: { 1005: 3, 1004: 1 }, why: '最近常自己煮飯' },
  { ic: '💧', t: '皮膚有點乾，想好好保養', k: '保養', w: { 1002: 3 }, why: '想好好保養' },
  { ic: '📦', t: '房間或辦公桌有點亂', k: '收納', w: { 1006: 2, 1012: 1, 1007: 1 }, why: '想把東西收整齊' },
  { ic: '🐾', t: '家裡有毛孩', k: '毛孩', w: { 1013: 4 }, why: '家裡有毛孩' },
  { ic: '👶', t: '家裡有小朋友', k: '小朋友', w: { 1003: 3, 1001: 2, 1011: 2 }, why: '家裡有小朋友' },
  { ic: '🌙', t: '最近常熬夜，需要補一下', k: '熬夜', w: { 1014: 3 }, why: '最近常熬夜' },
  { ic: '🏃', t: '想開始運動', k: '運動', w: { 1009: 3, 1015: 1 }, why: '想開始運動' },
  { ic: '🎮', t: '下班只想追劇、吃零食', k: '追劇', w: { 1008: 1, 1010: 2, 1004: 2 }, why: '下班想放鬆追劇' },
];
const game = { mode: '', step: 0, a: [] };
const QSETS = { quiz: QUIZ, gift: GIFT };
// 目前這一步的題目（左右滑 8 張卡片之後接預算題）；不是題目（是卡片）回傳 null
// 左右滑：8 張卡片之後接性別、預算兩題
const qOf = (step) => (game.mode === 'swipe' ? (step < CARDS.length ? null : [SEX_SW, BUDGET][step - CARDS.length]) : QSETS[game.mode]?.[step]);
const gameLen = () => (game.mode === 'swipe' ? CARDS.length + 2 : QSETS[game.mode]?.length || 1);
const skipped = (step) => !!qOf(step)?.skip?.(game.a);
function tomato() {
  const tm = $('#tomato'); tm.dataset.s = game.mode ? Math.min(3, Math.round((3 * game.step) / gameLen())) : 0;
  if (!reduce.matches) { tm.classList.add('pop'); setTimeout(() => tm.classList.remove('pop'), 260); }
}
async function stageSwap(html, dir = 1) {
  const st = $('#stage'), old = st.firstElementChild;
  if (old && !reduce.matches) await old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-40 * dir}px)` }], { duration: 160, easing: 'ease-in', fill: 'forwards' }).finished;
  st.innerHTML = html;
  const nw = st.firstElementChild;
  if (nw && !reduce.matches) nw.animate([{ opacity: 0, transform: `translateX(${40 * dir}px)` }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1)' });
}
const focusStage = () => $('#stage h3')?.focus({ preventScroll: true });
// 先在背景載入所有分類，玩完就能馬上推薦
const warm = () => loadMany(CATS.slice(1).map((c) => c[0])).catch(() => {});

// 暱稱：玩之前先輸入（存在這台裝置，下次不用再打），結果和分享圖都會用到
const NICK_KEY = 'tp_shop_nick';
const cleanNick = (v) => String(v ?? '').normalize('NFC').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
let nick = ''; try { nick = cleanNick(localStorage.getItem(NICK_KEY)); } catch {}
let nickNext = '';   // 輸入完暱稱後要開始的玩法（空＝回到選玩法）
function askName(next = '', dir = 1) {
  nickNext = next; game.mode = ''; game.step = 0; game.a = []; tomato();
  return stageSwap(`<form class="q nick" id="nickForm" novalidate><h3 tabindex="-1"><label for="nickIn">先告訴番茄，你叫什麼？</label></h3>
    <div class="nick-row"><input id="nickIn" name="nick" type="text" maxlength="12" autocomplete="nickname" enterkeyhint="go" placeholder="輸入暱稱" value="${esc(nick)}" aria-describedby="nickErr">
      <button class="btn" type="submit">開始玩</button></div>
    <p class="nick-err" id="nickErr" aria-live="polite"></p>
    <p class="nick-hint">最多 12 個字。暱稱只存在這台裝置，會出現在你的結果和分享圖上。</p>
    <div class="q-foot"><button class="link" type="button" data-restart>${nickNext ? '換個玩法' : '回到選玩法'}</button><button class="link" type="button" data-skip>不用了，我自己逛</button></div></form>`, dir)
    .then(() => { const i = $('#nickIn'); if (i) { i.focus({ preventScroll: true }); i.select(); } });   // 有上次的暱稱就整段選取，換人玩直接打字蓋掉
}
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'nickForm') return;
  e.preventDefault();
  const v = cleanNick($('#nickIn').value);
  if (!v) { $('#nickErr').textContent = '請先輸入暱稱，再開始玩。'; $('#nickIn').focus(); return; }
  nick = v; try { localStorage.setItem(NICK_KEY, v); } catch {}
  if (nickNext) start(nickNext, false); else chooser(1).then(focusStage);
});
// 先選玩法，選好後還沒有暱稱才問暱稱
// rec：從分享連結進來時，朋友玩過的那款標「朋友玩過」
function chooser(dir = 0, rec = '') {
  game.mode = ''; game.step = 0; game.a = []; tomato();
  const tag = (m) => (rec === m ? '<em class="rec-tag">朋友玩過</em>' : !rec && m === 'gift' ? '<em class="rec-tag">推薦</em>' : '');
  const btn = (m, ic, n, d) => `<button class="mode${m === 'gift' ? ' feat' : ''}${rec === m ? ' rec' : ''}" type="button" data-mode="${m}">${tag(m)}<i aria-hidden="true">${ic}</i><b>${n}</b><small>${d}</small></button>`;
  return stageSwap(`<div class="q"><h3 tabindex="-1">選一個玩法</h3>
    <div class="modes">
      ${btn('gift', '🎁', '送禮小幫手', '6 題幫你挑好禮物，聖誕交換禮物也搞定')}
      ${btn('quiz', '🍅', '番茄人格測驗', '8 題快問快答，看看你是哪種番茄')}
      ${btn('swipe', '👆', '生活卡片左右滑', '8 張卡片＋2 題，符合往右、不符合往左')}
    </div>
    <div class="q-foot"><span></span><button class="link" type="button" data-skip>不用了，我自己逛</button></div></div>`, dir);
}
// 每次從選玩法（或分享連結）開始都先問暱稱（同一台裝置可能換人玩；上次的暱稱會先填好）；「再玩一次」不再問
async function start(mode, ask = true) {
  if (ask || !nick) { await askName(mode); return; }
  game.mode = mode; game.step = 0; game.a = []; warm();
  if (mode === 'swipe') await askSwipe(true); else await askQuiz(1);
  focusStage();
}
const foot = () => `<div class="q-foot">${game.step ? '<button class="link" type="button" data-back>上一步</button>' : '<span></span>'}<button class="link" type="button" data-restart>換個玩法</button></div>`;

/* 番茄人格測驗 */
async function askQuiz(dir) {
  tomato();
  const q = qOf(game.step);
  // 被跳過的題目不算進題數（例如送毛孩就不問「對方喜歡什麼」）
  const shown = [...Array(gameLen()).keys()].filter((k) => !skipped(k));
  const prog = game.mode === 'swipe' ? `加碼題 ${game.step - CARDS.length + 1}/2` : `第 ${shown.indexOf(game.step) + 1}/${shown.length} 題`;
  await stageSwap(`<div class="q"><p class="prog">${prog}</p><h3 tabindex="-1">${esc(q.t)}</h3>
    <div class="ab n${q.o.length}">${q.o.map((o, k) => `<button class="ab-opt" type="button" data-ans="${k}"><i aria-hidden="true">${o.ic}</i><span>${esc(o.t)}</span></button>`).join('')}</div>
    ${foot()}</div>`, dir);
}
async function answer(k, btn) {
  btn?.classList.add('picked');
  game.a[game.step] = qOf(game.step).o[k]; game.a.length = game.step + 1;
  await new Promise((r) => setTimeout(r, ms(160)));
  game.step++;
  while (game.step < gameLen() && skipped(game.step)) { game.a[game.step] = null; game.step++; }
  if (game.step < gameLen()) { await askQuiz(1); focusStage(); } else { tomato(); result(); }
}

/* 生活卡片左右滑 */
const cardHtmlSw = (c, under) => `<div class="swcard${under ? ' under' : ''}"${under ? ' aria-hidden="true"' : ' id="swcard"'}><i aria-hidden="true">${c.ic}</i><p>${esc(c.t)}</p>${under ? '' : '<span class="stamp yes">是我</span><span class="stamp no">不是</span>'}</div>`;
async function askSwipe(swap) {
  tomato();
  const c = CARDS[game.step], nx = CARDS[game.step + 1];
  const html = `<div class="q sw"><p class="prog">第 ${game.step + 1}/${CARDS.length} 張</p><h3 tabindex="-1" class="sr">這張卡片符合你嗎？${esc(c.t)}</h3>
    <div class="deck">${nx ? cardHtmlSw(nx, true) : ''}${cardHtmlSw(c, false)}</div>
    <div class="sw-btns"><button class="sw-b no" type="button" data-swipe="0" aria-label="不是我">✕ 不是</button><button class="sw-b yes" type="button" data-swipe="1" aria-label="是我">♥ 是我</button></div>
    <p class="sw-hint">往右滑＝是我，往左滑＝不是（鍵盤可按 ← →）</p>
    ${foot()}</div>`;
  if (swap) await stageSwap(html, 1); else $('#stage').innerHTML = html;
  dragCard($('#swcard'));
}
let swBusy = false;
async function swipe(yes) {
  const el = $('#swcard'); if (!el || swBusy) return;
  swBusy = true;
  el.classList.add(yes ? 'is-yes' : 'is-no');
  if (!reduce.matches) {
    const cur = getComputedStyle(el).transform;
    await el.animate([{ transform: cur === 'none' ? 'none' : cur }, { transform: `translateX(${yes ? 520 : -520}px) rotate(${yes ? 24 : -24}deg)`, opacity: 0 }], { duration: 280, easing: 'ease-in', fill: 'forwards' }).finished;
  }
  game.a[game.step] = yes ? CARDS[game.step] : null; game.a.length = game.step + 1;
  game.step++; swBusy = false;
  if (game.step < CARDS.length) askSwipe(false); else { await askQuiz(1); focusStage(); }   // 卡片滑完接預算題
}
function dragCard(el) {
  if (!el) return;
  let x0 = null, dx = 0;
  el.addEventListener('pointerdown', (e) => { x0 = e.clientX; dx = 0; el.setPointerCapture(e.pointerId); el.classList.add('dragging'); });
  el.addEventListener('pointermove', (e) => {
    if (x0 == null) return; dx = e.clientX - x0;
    el.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    el.classList.toggle('is-yes', dx > 40); el.classList.toggle('is-no', dx < -40);
  });
  const end = () => {
    if (x0 == null) return; x0 = null; el.classList.remove('dragging');
    if (Math.abs(dx) > 90) swipe(dx > 0);
    else { el.style.transform = ''; el.classList.remove('is-yes', 'is-no'); }
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
document.addEventListener('keydown', (e) => {
  if (game.mode !== 'swipe' || !$('#swcard') || document.querySelector('dialog[open]') || e.target.closest?.('input, select, textarea')) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); swipe(true); } else if (e.key === 'ArrowLeft') { e.preventDefault(); swipe(false); }
});

/* 結果：加權 → 分類、番茄人格、三件推薦 */
function analyze() {
  const w = {}, why = {}, picks = game.a.filter(Boolean);
  for (const o of picks) for (const [m, v] of Object.entries(o.w || {})) { w[m] = (w[m] || 0) + v; if (o.why && (!why[m] || v > why[m].v)) why[m] = { v, t: o.why }; }
  const speed = picks.find((o) => o.sp)?.sp || 'any';
  const budget = picks.find((o) => 'bd' in o)?.bd || null;
  const sex = picks.find((o) => o.sex)?.sex || '';
  const ranked = Object.entries(w).sort((a, b) => b[1] - a[1]);
  const max = ranked[0]?.[1] || 0;
  let cats = ranked.filter(([, v]) => v >= max * 0.5).slice(0, 3).map(([m]) => m);
  const pet = game.mode === 'gift' && picks.find((o) => o.pet);
  if (pet) cats = ['1013'];
  const gift = game.mode === 'gift' ? { to: picks.find((o) => o.to)?.to || '', g: picks.find((o) => o.g)?.g || '禮物', vibe: picks.find((o) => o.vibe)?.vibe || '' } : null;
  // 人格跟著分數最高的分類走（推薦商品也從這裡挑，兩邊才一致）；同分時比整組分類的加總
  const tops = ranked.filter(([, v]) => v === max).map(([m]) => m);
  const persona = game.mode === 'quiz' && max ? PERSONAS.filter((p) => p.m.some((m) => tops.includes(m)))
    .map((p) => ({ p, v: p.m.reduce((s, m) => s + (w[m] || 0), 0) })).sort((a, b) => b.v - a.v)[0]?.p || null : null;
  const cards = game.mode === 'swipe' ? picks.filter((c) => c.k) : [];
  return { mode: game.mode, w, why, speed, budget, sex, gift, cats: cats.length ? cats : ['gold'], persona, keys: cards.map((c) => c.k), icons: cards.map((c) => c.ic) };
}
// 商品名稱寫明是這個性別用的（男士洗面乳、女用香水）會加分
const SEX_OWN = { m: /男(性|用|士|裝|款|生)|刮鬍/, f: /女(性|用|士|裝|款|生)/ };
const SEX_OTHER = { m: /女(性|用|士|裝|款|生)|孕婦|哺乳|胸罩|衛生棉|女神/, f: /男(性|用|士|裝|款|生)|刮鬍|鬍/ };
function pickThree(items, r) {
  const scored = items.map((x) => {
    let s = (r.w[x.m] || 0) * 8 + 40 * (1 - (x.rank - 1) / Math.max(x.total, 1));
    const why = [];
    // 性別：明顯是另一個性別用的商品往後排
    if (r.sex && SEX_OTHER[r.sex].test(x.name)) s -= 150;
    if (r.sex && SEX_OWN[r.sex].test(x.name)) { s += 40; why.push(r.sex === 'm' ? '男生適用' : '女生適用'); }
    if (r.budget) {
      const inB = x.price >= r.budget.lo && x.price < r.budget.hi;
      // 預算內一律優先；超出的照差距扣分，只在預算內不夠三件時補上
      s += inB ? 200 : -Math.min(150, Math.abs(x.price - (x.price < r.budget.lo ? r.budget.lo : r.budget.hi)) / 10);
      why.push(inB ? `在預算內（${r.budget.t}）` : '稍微超出預算');
    }
    if (r.why[x.m]) why.push(r.mode === 'gift' ? r.why[x.m].t : `因為你${r.why[x.m].t}`);
    if (x.rank <= 10 && BEST_IDS.has(x.m)) why.push(`${CAT_NAME[x.m]}熱銷第 ${x.rank} 名`);
    if (x.m === 'gold') why.push('今天的特價商品');
    if (r.speed === 'fast' && x.rocket) { s += 25; why.push('火箭速配，到貨快'); }
    if (r.speed === 'cheap') { s += 25 * (1 - Math.min(x.price, 3000) / 3000); if (x.first) why.push(`首購價只要 $${money(x.first)}`); }
    return { x, s, why: why.slice(0, 3) };
  }).sort((a, b) => b.s - a.s);
  // 同一個分類最多兩件，推薦比較多樣
  const out = [], per = {};
  const maxPer = r.cats.length === 1 ? 3 : 2;   // 只有一個分類（例如送毛孩）就不限制
  for (const c of scored) { if ((per[c.x.m] || 0) >= maxPer) continue; per[c.x.m] = (per[c.x.m] || 0) + 1; out.push(c); if (out.length === 3) break; }
  return out;
}
let lastResult = null;
async function result() {
  const r = analyze(); lastResult = r;
  await stageSwap(`<div class="q"><h3>${r.gift ? '正在幫你挑禮物…' : '正在分析你的生活習慣…'}</h3><p class="loading">從熱賣商品裡挑最適合的。</p></div>`, 1);
  let items;
  try { items = await loadMany(r.cats); }
  catch (e) {
    await stageSwap(`<div class="q"><h3 tabindex="-1">${esc(e.message)}</h3><div class="q-actions"><button class="btn" type="button" data-redo-result>再挑一次</button><button class="btn ghost" type="button" data-restart>換個玩法</button></div></div>`, 1);
    return;
  }
  const top = pickThree(items, r), medals = ['最適合你', '第二推薦', '第三推薦'];
  const g = r.gift, gTitle = g ? `送給${g.to}的${g.g}` : '';
  const head = g
    ? `<div class="persona"><span class="p-ic" aria-hidden="true">🎁</span><div><p class="p-kick">${esc(nick)}的禮物提案</p><h3 tabindex="-1">${esc(gTitle)}</h3><p>${esc([g.vibe, r.budget ? `預算 ${r.budget.t}` : '預算不設限'].filter(Boolean).join('・'))}</p></div></div><button class="btn go p-share" type="button" data-share>${isDesktop() ? '存成圖片' : '分享給朋友'}</button><h4 class="p-sub">番茄幫你挑了這三件</h4>`
    : r.persona
    ? `<div class="persona"><span class="p-ic" aria-hidden="true">${r.persona.ic}</span><div><p class="p-kick">${esc(nick)}，今天的你是</p><h3 tabindex="-1">${esc(r.persona.n)}</h3><p>${esc(r.persona.d)}</p></div></div><button class="btn go p-share" type="button" data-share>${isDesktop() ? '存成圖片' : '分享我的番茄人格'}</button><h4 class="p-sub">這三件很適合你</h4>`
    : r.keys.length ? `<h3 tabindex="-1">${esc(nick)}的生活關鍵字：${r.keys.map(esc).join('、')}</h3><button class="btn go p-share" type="button" data-share>${isDesktop() ? '存成圖片' : '分享我的生活關鍵字'}</button><p class="p-sub">依照這些情境，挑了這三件</p>`
      : '<h3 tabindex="-1">每張都不太像你？</h3><p class="p-sub">那先看看今天的特價，挑了這三件</p>';
  await stageSwap(`<div class="q result">${head}
    <ul class="picks">${top.map((c, k) => `<li class="pick"><span class="medal">${medals[k]}</span>${cheapHtml('corner')}<img src="${esc(c.x.img)}" alt="" loading="lazy">
      <div><p class="name">${esc(c.x.name)}</p>${priceHtml(c.x)}${c.why.length ? `<p class="why">${c.why.map(esc).join('<br>')}</p>` : ''}
      <div class="open"><button class="link" type="button" data-open="${esc(c.x.id)}">看詳情</button></div></div></li>`).join('')}</ul>
    <div class="q-actions">
      <button class="btn" type="button" data-see-all>看全部推薦商品</button>
      <button class="btn ghost" type="button" data-replay="${game.mode}">再玩一次</button>
      <button class="link" type="button" data-restart>換個玩法</button>
    </div></div>`, 1);
  focusStage();
}
// 開場彈出視窗：第一次來的客人直接在視窗裡玩（把首頁的遊戲區搬進視窗，關掉再搬回去，進度不會掉）
const GAME_SEEN = 'tp_shop_game_seen';
function openGameDlg() {
  const d = $('#gameDlg'); if (d.open) return;
  $('#gameSlot').append($('#stage'));
  d.showModal();
  $('#nickIn')?.focus();   // 要輸入暱稱時直接把游標放在輸入框
  try { localStorage.setItem(GAME_SEEN, '1'); } catch {}
}
$('#gameDlg').addEventListener('close', () => $('.guide').append($('#stage')));
function seeAll() {
  const r = lastResult; if (!r) return;
  if ($('#gameDlg').open) $('#gameDlg').close();
  view.q = ''; $('#q').value = '';
  view.src = r.cats; view.title = r.gift ? `送給${r.gift.to}的${r.gift.g}推薦` : r.persona ? `給${r.persona.n}的推薦` : r.cats[0] === 'gold' ? '每日特價' : '幫你挑的推薦';
  view.budget = r.budget;
  view.rocket = r.speed === 'fast'; $('#onlyRocket').checked = view.rocket;
  view.sort = r.speed === 'cheap' ? 'asc' : 'rank'; $('#sort').value = view.sort;
  renderGrid(true);
}
// 分享番茄人格：產生 1080×1350 分享圖（印上測驗網址）；手機用系統分享（圖片＋含連結的文字），其他情況跳出預覽可下載
const FONT = '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", "Heiti TC", sans-serif';
function wrapText(x, text, maxW) {
  const lines = []; let cur = '';
  for (const ch of String(text)) { if (x.measureText(cur + ch).width > maxW && cur) { lines.push(cur); cur = ch; } else cur += ch; }
  if (cur) lines.push(cur);
  return lines;
}
function rrect(x, l, t, w, h, r) { x.beginPath(); x.roundRect(l, t, w, h, r); }
const loadImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
// spec：{ brand, kick, icons[], title, desc, cta, foot }
async function shareImage(spec, url) {
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), ink = '#2e1e1a';
  // 背景：番茄紅＋格線
  x.fillStyle = '#d93a26'; x.fillRect(0, 0, W, H);
  x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 2;
  for (let i = 0; i <= W; i += 60) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); }
  for (let i = 0; i <= H; i += 60) { x.beginPath(); x.moveTo(0, i); x.lineTo(W, i); x.stroke(); }
  // 頂部：品牌
  const logo = await loadImg('/logo-mark.png');
  if (logo) { x.save(); x.beginPath(); x.arc(110, 100, 40, 0, Math.PI * 2); x.clip(); x.drawImage(logo, 70, 60, 80, 80); x.restore(); }
  x.fillStyle = '#fff'; x.font = `900 40px ${FONT}`; x.textBaseline = 'middle'; x.fillText(spec.brand, logo ? 170 : 70, 102);
  // 卡片（加一層深色位移陰影）
  x.fillStyle = '#9e2415'; rrect(x, 86, 196, 924, 960, 48); x.fill();
  x.fillStyle = '#fffdf8'; rrect(x, 70, 180, 924, 960, 48); x.fill();
  x.strokeStyle = ink; x.lineWidth = 8; x.stroke();
  x.textAlign = 'center';
  x.fillStyle = ink; x.font = `700 44px ${FONT}`; x.fillText(spec.kick, 532, 285);
  // 圖示圓
  const EMOJI = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';
  const ics = spec.icons.slice(0, 4);
  if (ics.length <= 1) {
    x.fillStyle = '#ffc93c'; x.beginPath(); x.arc(532, 470, 130, 0, Math.PI * 2); x.fill(); x.lineWidth = 8; x.stroke();
    x.font = `150px ${EMOJI}, ${FONT}`; x.fillText(ics[0] || '🍅', 532, 480);
  } else {
    // 多個圖示排成一列（右滑的生活卡片）
    const r = 88, gap = 28, w0 = ics.length * 2 * r + (ics.length - 1) * gap;
    ics.forEach((ic, k) => {
      const cx = 532 - w0 / 2 + r + k * (2 * r + gap);
      x.fillStyle = '#ffc93c'; x.beginPath(); x.arc(cx, 470, r, 0, Math.PI * 2); x.fill(); x.lineWidth = 7; x.stroke();
      x.font = `96px ${EMOJI}, ${FONT}`; x.fillText(ic, cx, 478);
    });
  }
  // 人格名稱與描述
  const big = [...spec.title].length <= 9, fs = big ? 92 : 72, lh = big ? 104 : 86;
  x.fillStyle = '#9e2415'; x.font = `900 ${fs}px ${FONT}`;
  const nameLines = wrapText(x, spec.title, 820).slice(0, 3); let y = 700 - (nameLines.length - 1) * (lh / 2);
  for (const l of nameLines) { x.fillText(l, 532, y); y += lh; }
  x.fillStyle = ink; x.font = `500 42px ${FONT}`;
  y += 20; for (const l of wrapText(x, spec.desc, 780).slice(0, 2)) { x.fillText(l, 532, y); y += 64; }
  // 底部：邀請＋網址
  x.fillStyle = '#ffc93c'; rrect(x, 150, 1000, 764, 96, 48); x.fill(); x.lineWidth = 6; x.stroke();
  x.fillStyle = ink; x.font = `900 46px ${FONT}`; x.fillText(spec.cta, 532, 1049);
  x.fillStyle = '#fff'; x.font = `700 38px ${FONT}`; x.fillText(url.replace(/^https?:\/\//, ''), 540, 1235);
  x.font = `500 30px ${FONT}`; x.fillText(spec.foot, 540, 1290);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
// 電腦（滑鼠操作）：直接存成圖片；手機：用系統分享（圖片＋含連結的文字），不支援時也改成存圖片
const isDesktop = () => matchMedia('(hover: hover) and (pointer: fine)').matches;
function saveImage(blob, name) {
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}
function shareSpec(r) {
  const who = nick ? `我（${nick}）` : '我';
  // 送禮：不寫送誰、送什麼，免得收禮的人看到少了驚喜
  if (r.gift) {
    const url = `${location.origin}/shop/?play=gift`;
    return { url, title: 'Tomatopick 送禮小幫手', file: `tomatopick-${nick || '我'}的送禮小幫手.png`,
      text: `${who}用番茄挑好禮物了🎁！你還在煩惱送什麼嗎？來挑挑看 👉 ${url}`,
      img: { brand: 'Tomatopick 送禮小幫手', kick: nick ? `「${nick}」的禮物` : '我的禮物', icons: ['🎁'], title: '搞定了！',
        desc: '回答 6 題，番茄幫我挑好禮物了。你還在煩惱送什麼嗎？', cta: '還在煩惱送什麼？來挑挑看', foot: '打開網址，20 秒挑好禮物' } };
  }
  if (r.persona) {
    const p = r.persona, url = `${location.origin}/shop/?play=quiz`;
    return { url, title: 'Tomatopick 番茄人格測驗', file: `tomatopick-${nick || '我'}的番茄人格.png`,
      text: `${who}今天是「${p.n}」${p.ic}！你是哪一種番茄？來玩玩看 👉 ${url}`,
      img: { brand: 'Tomatopick 番茄人格測驗', kick: nick ? `今天的「${nick}」是` : '今天的我是', icons: [p.ic], title: p.n, desc: p.d,
        cta: '你是哪一種番茄？來玩玩看', foot: '打開網址，20 秒測出你的番茄人格' } };
  }
  if (r.keys.length) {
    const url = `${location.origin}/shop/?play=swipe`, kw = r.keys.join('、');
    return { url, title: 'Tomatopick 生活卡片左右滑', file: `tomatopick-${nick || '我'}的生活關鍵字.png`,
      text: `${who}的生活關鍵字是「${kw}」！你的是什麼？來滑滑看 👉 ${url}`,
      img: { brand: 'Tomatopick 生活卡片左右滑', kick: nick ? `「${nick}」的生活關鍵字` : '我的生活關鍵字', icons: r.icons, title: kw,
        desc: '滑了 8 張生活卡片，番茄幫我挑了最適合的好物。', cta: '你的生活關鍵字是什麼？來滑滑看', foot: '打開網址，20 秒滑出你的生活關鍵字' } };
  }
  return null;
}
async function share(btn) {
  const sp = lastResult && shareSpec(lastResult); if (!sp) return;
  const label = btn.textContent; btn.disabled = true; btn.textContent = '產生圖片中…';
  try {
    const blob = await shareImage(sp.img, sp.url);
    if (!blob) throw new Error();
    if (!isDesktop()) {
      const file = new File([blob], sp.file, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: sp.title, text: sp.text }); return; }
        catch (e) { if (e.name === 'AbortError') return; }   // 客人自己取消
      }
    }
    saveImage(blob, sp.file);
    btn.textContent = '圖片已存好';
    setTimeout(() => { btn.textContent = label; }, 2500);
  } catch {
    btn.textContent = '圖片產生失敗，再按一次';
    setTimeout(() => { btn.textContent = label; }, 2500);
  } finally { btn.disabled = false; }
}

/* ---------- 事件 ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('button, a'); if (!b) return;
  const d = b.dataset;
  if (d.open) { openDetail(d.open); return; }
  if ('close' in d) { b.closest('dialog')?.close(); return; }
  if (d.cat) { view.q = ''; $('#q').value = ''; view.src = [d.cat]; view.title = titleOf(d.cat); view.budget = null; renderGrid(false); return; }
  if (d.ev) { view.q = ''; $('#q').value = ''; view.src = ['e' + d.ev]; view.title = titleOf('e' + d.ev); view.budget = null; renderGrid(true); return; }
  if (d.clear === 'q') { view.q = ''; $('#q').value = ''; renderGrid(false); return; }
  if (d.clear === 'budget') { view.budget = null; renderGrid(false); return; }
  if ('retry' in d) { renderGrid(false); renderBelt(); return; }
  if (d.mode) { start(d.mode); return; }
  if (d.ans) { answer(Number(d.ans), b); return; }
  if (d.swipe) { swipe(d.swipe === '1'); return; }
  if (d.replay) { start(d.replay, false); return; }
  if ('share' in d) { share(b); return; }
  if ('back' in d) { game.step = Math.max(0, game.step - 1); while (game.step > 0 && skipped(game.step)) game.step--; game.a.length = game.step; if (qOf(game.step)) askQuiz(-1); else askSwipe(true); return; }
  if ('skip' in d) { if ($('#gameDlg').open) $('#gameDlg').close(); else $('.belt-sec').scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth' }); return; }
  if ('restart' in d) { chooser(-1).then(focusStage); return; }
  if ('redoResult' in d) { result(); return; }
  if ('seeAll' in d) { seeAll(); return; }
});
// 點抽屜外的暗色背景關閉
document.querySelectorAll('dialog').forEach((dl) => dl.addEventListener('click', (e) => { if (e.target === dl) dl.close(); }));
$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#q').value.trim().slice(0, 40);
  if (!q) { $('#q').focus(); return; }
  view.q = q; renderGrid(true);
});
$('#onlyRocket').addEventListener('change', (e) => { view.rocket = e.target.checked; renderGrid(false); });
$('#sort').addEventListener('change', (e) => { view.sort = e.target.value; renderGrid(false); });
$('#beltPause').addEventListener('click', (e) => {
  const on = $('#belt').classList.toggle('paused');
  e.currentTarget.setAttribute('aria-pressed', on); e.currentTarget.textContent = on ? '繼續轉台' : '暫停轉台';
});

/* ---------- 開始 ---------- */
(function init() {
  const u = new URL(location.href), c = u.searchParams.get('c'), q = (u.searchParams.get('q') || '').trim().slice(0, 40);
  if (q) { view.q = q; $('#q').value = q; }
  else if (c && M_RE.test(c)) { view.src = [c]; view.title = titleOf(c); }
  const play = u.searchParams.get('play');
  if (play === 'quiz' || play === 'swipe' || play === 'gift') { chooser(0, play); $('.guide').scrollIntoView(); } else chooser(0);
  // 第一次來、而且不是從分類／搜尋／分享連結進來：稍等一下跳出遊戲視窗（每台裝置只跳一次）
  let seen = false; try { seen = !!localStorage.getItem(GAME_SEEN); } catch {}
  if (!seen && !play && !c && !q) setTimeout(() => { if (!document.querySelector('dialog[open]')) openGameDlg(); }, 1200);
  renderBelt(); renderEvents();
  // 熱門分類、活動的名稱要等清單回來；網址指定的是它們時先等一下再畫商品牆
  const hc = loadMeta('hotcats').then(() => catsBar()).catch(() => {});
  const wait = c && c[0] === 'h' ? hc : c && c[0] === 'e' ? loadMeta('events').catch(() => {}) : null;
  if (wait) wait.then(() => { view.title = titleOf(c) || '商品'; renderGrid(false); }); else renderGrid(false);
})();
