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
// 每件商品都標註「酷澎買更便宜」
const cheapHtml = (cls = '') => `<span class="cheap ${cls}">酷澎買更便宜</span>`;
const goLink = (x, label = '到酷澎買更便宜', cls = 'btn go') => `<a class="${cls}" href="${esc(x.url)}" target="_blank" rel="sponsored nofollow noopener">${label}</a>`;
function swap(fn) {
  if (document.startViewTransition && !reduce.matches) document.startViewTransition(fn);
  else fn();
}

/* ---------- 購物清單 ---------- */
const BAG_KEY = 'tp_shop_bag';
let bag = (() => { try { const v = JSON.parse(localStorage.getItem(BAG_KEY) || '[]'); return Array.isArray(v) ? v.slice(0, 100) : []; } catch { return []; } })();
const inBag = (id) => bag.some((b) => b.id === id);
function saveBag() {
  try { localStorage.setItem(BAG_KEY, JSON.stringify(bag)); } catch {}
  $('#bagN').textContent = bag.length;
  document.querySelectorAll('[data-add]').forEach((b) => {
    const on = inBag(b.dataset.add);
    b.setAttribute('aria-pressed', on);
    if (b.classList.contains('add')) { b.textContent = on ? '✓' : '+'; b.setAttribute('aria-label', `${on ? '移出' : '加入'}購物清單：${b.dataset.name || ''}`); }
    else b.textContent = on ? '已在購物清單' : '加入購物清單';
  });
}
function toggleBag(id, fromImg) {
  const x = byId.get(id) || bag.find((b) => b.id === id); if (!x) return;
  if (inBag(id)) bag = bag.filter((b) => b.id !== id);
  else {
    bag.unshift({ id: x.id, name: x.name, price: x.price, img: x.img, url: x.url, rocket: x.rocket, free: x.free, first: x.first, m: x.m });
    if (fromImg) fly(fromImg);
  }
  saveBag();
  if ($('#bag').open) renderBag();
}
// 加入清單：商品圖飛進右上角的購物清單
function fly(img) {
  if (reduce.matches || !img?.getBoundingClientRect) return;
  const a = img.getBoundingClientRect(), b = $('#bagBtn').getBoundingClientRect();
  if (!a.width) return;
  const f = document.createElement('img'); f.className = 'fly'; f.src = img.src; f.alt = '';
  f.style.left = `${a.left + a.width / 2 - 35}px`; f.style.top = `${a.top + a.height / 2 - 35}px`;
  document.body.append(f);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
  f.animate([
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 80}px) scale(.8)`, opacity: 1, offset: 0.5 },
    { transform: `translate(${dx}px, ${dy}px) scale(.2)`, opacity: 0.3 },
  ], { duration: 650, easing: 'cubic-bezier(.4,0,.6,1)' }).finished.then(() => {
    f.remove();
    $('#bagBtn').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 300 });
  });
}
// 一次買齊：酷澎沒辦法從外部直接放進購物車，瀏覽器也會擋一次開很多分頁，
// 所以依序開啟每件商品（每次都是使用者點的連結），客人在酷澎加入購物車後回來按下一件，最後在酷澎一次結帳。
const opened = new Set();   // 這次已開過的商品（只在這個分頁記住）
function renderBag() {
  const ul = $('#bagList'), run = $('#bagRun');
  if (!bag.length) { ul.innerHTML = '<li class="msg">清單是空的。看到喜歡的商品，按「+」先存起來。</li>'; $('#bagSum').textContent = ''; run.innerHTML = ''; return; }
  ul.innerHTML = bag.map((x) => `<li class="bag-item${opened.has(x.id) ? ' done' : ''}"><img src="${esc(x.img)}" alt="" loading="lazy">
    <div><p class="name">${opened.has(x.id) ? '<span class="ok">✓ 已開啟</span>' : ''}${esc(x.name)}</p>${cheapHtml('sm')}
    <div class="bag-row">${priceHtml(x)}<button type="button" data-rm="${esc(x.id)}">移除</button><a href="${esc(x.url)}" target="_blank" rel="sponsored nofollow noopener" data-opened="${esc(x.id)}">單買這件</a></div></div></li>`).join('');
  const sum = bag.reduce((s, x) => s + (x.price || 0), 0);
  $('#bagSum').textContent = `共 ${bag.length} 件，合計約 $${money(sum)}（以酷澎結帳金額為準）`;
  const next = bag.find((x) => !opened.has(x.id)), n = bag.filter((x) => opened.has(x.id)).length;
  run.innerHTML = next
    ? `<h3>一次買齊 ${bag.length} 件</h3>
       <ol class="how"><li>按下面的按鈕開啟商品，在酷澎按「加入購物車」</li><li>回到這裡按下一件，直到全部加完</li><li>在酷澎購物車一次結帳</li></ol>
       <a class="btn go buyall" href="${esc(next.url)}" target="_blank" rel="sponsored nofollow noopener" data-opened="${esc(next.id)}">${n ? `開啟下一件（${n + 1}/${bag.length}）` : `開始一次買齊（1/${bag.length}）`}</a>
       <p class="run-name">${esc(next.name)}</p>`
    : `<h3>全部 ${bag.length} 件都開過了</h3><p class="run-name">確認每件都加入酷澎購物車後，到酷澎購物車一次結帳就完成了。</p>
       <button class="link" type="button" data-rerun>重新從第一件開始</button>`;
}

/* ---------- 商品詳情 ---------- */
async function openDetail(id) {
  const x = byId.get(id) || bag.find((b) => b.id === id); if (!x) return;
  const d = $('#detail');
  $('#detailIn').innerHTML = `<div class="drawer-top"><span class="d-cat">${esc(nameOf(x.m) || x.cat || '')}${x.rank && BEST_IDS.has(x.m) ? `熱銷第 ${x.rank} 名` : x.m[0] === 'h' ? ` 熱門分類第 ${x.rank} 名` : ''}</span><button class="x" type="button" data-close aria-label="關閉">✕</button></div>
    <img class="d-img" src="${esc(x.img)}" alt="">
    <h2 class="d-name" id="dName">${esc(x.name)}</h2>
    <div class="d-pr">${priceHtml(x, 'd-price')}${cheapHtml()}</div>
    ${tagsHtml(x)}
    <div class="d-act">${goLink(x)}<button class="btn ghost" type="button" data-add="${esc(x.id)}" aria-pressed="false">加入購物清單</button></div>
    <div class="d-more" id="dMore"></div>`;
  saveBag();
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  try {
    const same = (await load(x.m)).filter((y) => y.id !== x.id);
    const near = same.sort((a, b) => Math.abs(a.price - x.price) - Math.abs(b.price - x.price)).slice(0, 3);
    if (near.length && d.open) $('#dMore').innerHTML = `<h3>價格差不多的同類商品</h3><ul>${near.map((y) => `<li><button type="button" data-open="${esc(y.id)}"><img src="${esc(y.img)}" alt="" loading="lazy">${priceHtml(y)}<span class="sr">${esc(y.name)}</span></button></li>`).join('')}</ul>`;
  } catch {}
}

/* ---------- 商品牆 ---------- */
const view = { src: ['gold'], title: '每日特價', q: '', budget: null, rocket: false, sort: 'rank' };
function catsBar() {
  const btn = (id, n) => `<button class="cat" type="button" data-cat="${id}" aria-pressed="${!view.q && view.src.length === 1 && view.src[0] === id}">${esc(n)}</button>`;
  $('#cats').innerHTML = btn('gold', '每日特價')
    + `<span class="cat-g">熱銷排行</span>${CATS.slice(1).map(([id, n]) => btn(id, n)).join('')}`
    + (meta.hotcats.length ? `<span class="cat-g">熱門分類</span>${meta.hotcats.slice(0, 12).map((c) => btn('h' + c.id, c.name)).join('')}` : '');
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
  <div class="card-foot">${priceHtml(x)}<button class="add" type="button" data-add="${esc(x.id)}" data-name="${esc(x.name.slice(0, 40))}" aria-pressed="false">+</button></div>
</li>`;
let gridTicket = 0;
async function renderGrid(scroll) {
  const t = ++gridTicket;
  catsBar(); chips();
  $('#listTitle').textContent = view.q ? `搜尋「${view.q}」` : view.title;
  const ev = !view.q && view.src.length === 1 && view.src[0][0] === 'e' && meta.events.find((e) => 'e' + e.id === view.src[0]);
  $('#evBar').innerHTML = ev ? `<p>${ev.end ? `活動到 ${esc(mmdd(ev.end))}。` : ''}這裡列出部分活動商品，完整活動在酷澎。</p>${goLink(ev, '到酷澎逛完整活動')}` : '';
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
  }
  if (view.budget) list = list.filter((x) => x.price >= view.budget.lo && x.price < view.budget.hi);
  if (view.rocket) list = list.filter((x) => x.rocket);
  if (view.sort === 'asc') list = [...list].sort((a, b) => a.price - b.price);
  else if (view.sort === 'desc') list = [...list].sort((a, b) => b.price - a.price);
  else if (view.src.length > 1 || view.q) list = [...list].sort((a, b) => a.rank / a.total - b.rank / b.total);
  swap(() => {
    $('#listN').textContent = `${list.length} 件`;
    grid.innerHTML = list.length ? list.map(cardHtml).join('')
      : `<li class="msg">${view.q ? `所有分類裡都沒有「${esc(view.q)}」。換個說法，或拿掉一些條件再找一次。` : '沒有符合條件的商品。拿掉一些條件再看看。'}</li>`;
    saveBag();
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
async function renderEvents() {
  const sec = $('.events'), ul = $('#evList');
  try {
    const evs = await loadMeta('events');
    if (!evs.length) { sec.hidden = true; return; }
    ul.innerHTML = evs.map((e) => `<li class="ev">
      <button class="ev-open" type="button" data-ev="${esc(e.id)}">
        ${e.banner ? `<img src="${esc(e.banner)}" alt="" loading="lazy">` : `<span class="ev-noimg" aria-hidden="true">🎉</span>`}
        <span class="ev-name">${esc(e.name)}</span>
        <span class="ev-meta">${[e.end ? `到 ${mmdd(e.end)}` : '', e.count ? `${money(e.count)} 件商品` : ''].filter(Boolean).join('，')}</span>
      </button>
      ${goLink(e, '到酷澎逛活動', 'ev-go')}
    </li>`).join('');
    sec.hidden = false;
  } catch { sec.hidden = true; }
}

/* ---------- 幫你挑 ---------- */
const Q = [
  { t: '這次想買什麼？', k: 'what', o: [
    { ic: '🍳', t: '廚房好物', s: '鍋具、保鮮、餐具', m: ['1005'] },
    { ic: '🏠', t: '居家生活', s: '清潔、收納、家飾', m: ['1006', '1007'] },
    { ic: '💄', t: '美妝保養', s: '保養、彩妝、洗沐', m: ['1002'] },
    { ic: '🍪', t: '吃的喝的', s: '零食、飲品、保健', m: ['1004', '1014'] },
    { ic: '🔌', t: '3C 家電', s: '小家電、配件', m: ['1008'] },
    { ic: '🍼', t: '媽媽寶寶', s: '母嬰、童裝、玩具', m: ['1003', '1001', '1011'] },
    { ic: '🐾', t: '毛孩用品', s: '飼料、零食、用品', m: ['1013'] },
    { ic: '👟', t: '運動穿搭', s: '運動、服飾', m: ['1009', '1015'] },
    { ic: '📚', t: '書和文具', s: '書籍、辦公用品', m: ['1010', '1012'] },
    { ic: '🎲', t: '都可以', s: '先看今天的特價', m: ['gold'] },
  ] },
  { t: '預算大概多少？', k: 'budget', o: [
    { ic: '🪙', t: '300 元以內', b: [0, 300] },
    { ic: '💵', t: '300–1,000 元', b: [300, 1000] },
    { ic: '💳', t: '1,000–3,000 元', b: [1000, 3000] },
    { ic: '🎁', t: '3,000 元以上', b: [3000, Infinity] },
    { ic: '🙆', t: '不設限', b: null },
  ] },
  { t: '多快要拿到？', k: 'speed', o: [
    { ic: '🚀', t: '越快越好', s: '火箭速配優先', v: 'fast' },
    { ic: '🏷️', t: '便宜比較重要', s: '價格低的優先', v: 'cheap' },
    { ic: '🙂', t: '都可以', s: '熱銷的優先', v: 'any' },
  ] },
];
const quiz = { step: 0, a: [] };
function tomato() {
  const tm = $('#tomato'); tm.dataset.s = quiz.a.length;
  if (!reduce.matches) { tm.classList.add('pop'); setTimeout(() => tm.classList.remove('pop'), 260); }
  [...$('#steps').children].forEach((li, k) => { li.className = k < quiz.a.length ? 'done' : k === quiz.step ? 'on' : ''; });
}
async function stageSwap(html, dir = 1) {
  const st = $('#stage'), old = st.firstElementChild;
  if (old && !reduce.matches) await old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-40 * dir}px)` }], { duration: 160, easing: 'ease-in', fill: 'forwards' }).finished;
  st.innerHTML = html;
  const nw = st.firstElementChild;
  if (nw && !reduce.matches) nw.animate([{ opacity: 0, transform: `translateX(${40 * dir}px)` }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1)' });
}
function askHtml() {
  const q = Q[quiz.step];
  return `<div class="q"><h3 tabindex="-1">${esc(q.t)}</h3>
    <ul class="opts">${q.o.map((o, k) => `<li><button class="opt" type="button" data-pick="${k}"><i aria-hidden="true">${o.ic}</i><span>${esc(o.t)}${o.s ? `<small>${esc(o.s)}</small>` : ''}</span></button></li>`).join('')}</ul>
    <div class="q-foot">${quiz.step ? '<button class="link" type="button" data-back>上一題</button>' : '<span></span>'}<button class="link" type="button" data-skip>不用了，我自己逛</button></div></div>`;
}
async function ask(dir) {
  tomato();
  await stageSwap(askHtml(), dir);
  if (dir !== 0) $('#stage h3')?.focus({ preventScroll: true });
}
async function pick(k, btn) {
  btn?.classList.add('picked');
  quiz.a[quiz.step] = Q[quiz.step].o[k];
  quiz.a.length = quiz.step + 1;
  if (quiz.step === 0) loadMany(quiz.a[0].m).catch(() => {});   // 先在背景載入，答完就能馬上推薦
  await new Promise((r) => setTimeout(r, ms(140)));
  if (quiz.step < Q.length - 1) { quiz.step++; ask(1); }
  else { quiz.step = Q.length; tomato(); result(); }
}
function score(items, what, budget, speed) {
  const [lo, hi] = budget?.b || [0, Infinity];
  const inBudget = items.filter((x) => x.price >= lo && x.price < hi);
  const pool = inBudget.length >= 3 ? inBudget : items;
  const maxP = Math.max(...pool.map((x) => x.price), 1);
  return pool.map((x) => {
    const why = []; let s = 40 * (1 - (x.rank - 1) / Math.max(x.total, 1));
    if (x.rank <= 10 && BEST_IDS.has(x.m)) why.push(`${CAT_NAME[x.m]}熱銷第 ${x.rank} 名`);
    if (x.m === 'gold') why.push('今天的特價商品');
    if (budget?.b) {
      if (x.price >= lo && x.price < hi) { s += 30; why.push(`在 ${budget.t} 的預算內`); }
      else s -= Math.min(30, Math.abs(x.price - (x.price < lo ? lo : hi)) / Math.max(hi === Infinity ? lo : hi, 1) * 30);
    }
    if (speed === 'fast') { if (x.rocket) { s += 25; why.push('火箭速配，到貨快'); } }
    else if (speed === 'cheap') { s += 25 * (1 - x.price / maxP); if (x.first) { s += 10; why.push(`首購價只要 $${money(x.first)}`); } }
    if (x.free) { s += 4; if (why.length < 3) why.push('免運'); }
    if (x.first && speed !== 'cheap' && why.length < 3) why.push(`首購價 $${money(x.first)}`);
    return { x, s, why: why.slice(0, 3) };
  }).sort((a, b) => b.s - a.s);
}
async function result() {
  const [what, budget, speed] = quiz.a;
  await stageSwap('<div class="q"><h3>正在從熱銷商品裡挑…</h3><p class="loading">比對分類、預算和到貨速度。</p></div>', 1);
  let items;
  try { items = await loadMany(what.m); }
  catch (e) {
    await stageSwap(`<div class="q"><h3 tabindex="-1">${esc(e.message)}</h3><div class="q-actions"><button class="btn" type="button" data-redo-result>再挑一次</button><button class="btn ghost" type="button" data-restart>重新回答</button></div></div>`, 1);
    return;
  }
  const ranked = score(items, what, budget, speed?.v), top = ranked.slice(0, 3);
  const medals = ['最適合你', '第二推薦', '第三推薦'];
  const match = items.filter((x) => (!budget?.b || (x.price >= budget.b[0] && x.price < budget.b[1])) && (speed?.v !== 'fast' || x.rocket));
  const summary = [what.t === '都可以' ? '今日特價' : what.t, budget?.b ? budget.t : '', speed?.v === 'fast' ? '火箭速配' : speed?.v === 'cheap' ? '便宜優先' : ''].filter(Boolean).join('、');
  await stageSwap(`<div class="q"><h3 tabindex="-1">依「${esc(summary)}」挑了這三件</h3>
    <ul class="picks">${top.map((r, k) => `<li class="pick"><span class="medal">${medals[k]}</span>${cheapHtml('corner')}<img src="${esc(r.x.img)}" alt="" loading="lazy">
      <div><p class="name">${esc(r.x.name)}</p>${priceHtml(r.x)}${r.why.length ? `<p class="why">${r.why.map(esc).join('<br>')}</p>` : ''}
      <div class="open"><button class="link" type="button" data-open="${esc(r.x.id)}">看詳情</button></div></div></li>`).join('')}</ul>
    <div class="q-actions">
      <button class="btn" type="button" data-see-all>看全部符合的 ${match.length || items.length} 件</button>
      <button class="btn ghost" type="button" data-restart>重新回答</button>
    </div></div>`, 1);
  $('#stage h3')?.focus({ preventScroll: true });
}
function seeAll() {
  const [what, budget, speed] = quiz.a;
  view.q = ''; $('#q').value = '';
  view.src = what.m; view.title = what.t === '都可以' ? '每日特價' : what.t;
  view.budget = budget?.b ? { lo: budget.b[0], hi: budget.b[1], t: budget.t } : null;
  view.rocket = speed?.v === 'fast'; $('#onlyRocket').checked = view.rocket;
  view.sort = speed?.v === 'cheap' ? 'asc' : 'rank'; $('#sort').value = view.sort;
  renderGrid(true);
}

/* ---------- 事件 ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('button, a'); if (!b) return;
  const d = b.dataset;
  if (d.open) { openDetail(d.open); return; }
  if (d.add) { const img = b.closest('.card, .drawer-in')?.querySelector('img'); toggleBag(d.add, img); return; }
  if (d.rm) { toggleBag(d.rm); return; }
  if (d.opened) { opened.add(d.opened); setTimeout(renderBag, 0); return; }
  if ('rerun' in d) { opened.clear(); renderBag(); return; }
  if ('close' in d) { b.closest('dialog')?.close(); return; }
  if (d.cat) { view.q = ''; $('#q').value = ''; view.src = [d.cat]; view.title = titleOf(d.cat); view.budget = null; renderGrid(false); return; }
  if (d.ev) { view.q = ''; $('#q').value = ''; view.src = ['e' + d.ev]; view.title = titleOf('e' + d.ev); view.budget = null; renderGrid(true); return; }
  if (d.clear === 'q') { view.q = ''; $('#q').value = ''; renderGrid(false); return; }
  if (d.clear === 'budget') { view.budget = null; renderGrid(false); return; }
  if ('retry' in d) { renderGrid(false); renderBelt(); return; }
  if (d.pick) { pick(Number(d.pick), b); return; }
  if ('back' in d) { quiz.step = Math.max(0, quiz.step - 1); quiz.a.length = quiz.step; ask(-1); return; }
  if ('skip' in d) { $('.belt-sec').scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth' }); return; }
  if ('restart' in d) { quiz.step = 0; quiz.a = []; ask(-1); return; }
  if ('redoResult' in d) { result(); return; }
  if ('seeAll' in d) { seeAll(); return; }
});
// 點抽屜外的暗色背景關閉
document.querySelectorAll('dialog').forEach((dl) => dl.addEventListener('click', (e) => { if (e.target === dl) dl.close(); }));
$('#bagBtn').addEventListener('click', () => { renderBag(); $('#bag').showModal(); });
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
window.addEventListener('storage', (e) => { if (e.key === BAG_KEY) { try { bag = JSON.parse(e.newValue || '[]'); } catch { bag = []; } saveBag(); } });

/* ---------- 開始 ---------- */
(function init() {
  const u = new URL(location.href), c = u.searchParams.get('c'), q = (u.searchParams.get('q') || '').trim().slice(0, 40);
  if (q) { view.q = q; $('#q').value = q; }
  else if (c && M_RE.test(c)) { view.src = [c]; view.title = titleOf(c); }
  saveBag(); ask(0); renderBelt(); renderEvents();
  // 熱門分類、活動的名稱要等清單回來；網址指定的是它們時先等一下再畫商品牆
  const hc = loadMeta('hotcats').then(() => catsBar()).catch(() => {});
  const wait = c && c[0] === 'h' ? hc : c && c[0] === 'e' ? loadMeta('events').catch(() => {}) : null;
  if (wait) wait.then(() => { view.title = titleOf(c) || '商品'; renderGrid(false); }); else renderGrid(false);
})();
