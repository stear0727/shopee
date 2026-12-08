'use strict';
/* ========== 酷澎 Partners API 頁面：熱銷排行、關鍵字搜尋、每日特價、熱門活動、分潤報表 ==========
 * 資料經由 /api/coupang（伺服器端簽章，金鑰只在 Netlify 環境變數）。
 * 商品可複製推廣連結（夥伴短網址 coupa.ng）或直接做串文。
 * 分潤報表（顯示在「點擊統計」頁）：每天中午 12:00 更新。
 * 用到 app.js 的共用函式（$、esc、fmt、num、items、makeItem、blankDraft、rescore、save、store、toast、copy、okDest、autoCat、VIEWS、RENDER、ACT、route）。
 */
const CP_BEST = { 1001: '童裝', 1002: '美妝', 1003: '母嬰', 1004: '食品', 1005: '廚具', 1006: '生活用品', 1007: '居家裝飾', 1008: '家電數位', 1009: '運動休閒', 1010: '書籍影音', 1011: '玩具嗜好', 1012: '文具辦公', 1013: '寵物用品', 1014: '保健食品', 1015: '服飾' };
const CP_PAGES = {
  cpbest: { t: '酷澎熱銷排行', ic: '🏆' },
  cpsearch: { t: '酷澎關鍵字搜尋', ic: '🔎' },
  cpgold: { t: '酷澎每日特價', ic: '⚡' },
  cpevent: { t: '酷澎熱門活動', ic: '🎉' },
};
const cp = { res: store.get('cpRes', {}) };   // 各頁最近一次的結果（重新整理後仍顯示）
const cpSave = () => store.set('cpRes', cp.res);
const cpToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const cpYmd = (d) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
const cpDash = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;

async function cpApi(op, params = {}, btn) {
  const h = { 'Content-Type': 'application/json' }; if (S.accessCode) h['x-access-code'] = S.accessCode;
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = '讀取中…'; }
  try {
    const r = await fetch('/api/coupang', { method: 'POST', headers: h, body: JSON.stringify({ op, params }) });
    let j; try { j = await r.json(); } catch { j = { ok: false, error: `伺服器回應格式錯誤（HTTP ${r.status}）` }; }
    if (!r.ok || !j.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.status = r.status; e.retry = j.retryAfter; throw e; }
    return j;
  } catch (e) {
    if (e instanceof TypeError) e.message = '無法連線到伺服器，請檢查網路';
    throw e;
  } finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
}
// 商品資料只留需要的欄位（API 的追蹤網址很長，不存；分潤連結改用夥伴短網址）
const cpProd = (p) => ({ id: String(p.productId), name: String(p.productName || '').slice(0, 160), price: num(p.productPrice), first: num(p.firstPurchasePrice) || 0,
  img: safeUrl(p.productImage), cat: String(p.categoryName || '').slice(0, 30), rocket: !!p.isRocket, free: !!p.isFreeShipping, rank: num(p.rank) || 0 });
// 夥伴短網址（商品或活動），存在本機避免重複呼叫
async function cpLink(kind, cid, btn) {
  // 活動連結帶追蹤參數 ev_活動ID（訂單報表會帶回來，點擊統計才能算出每個活動的成效）；舊的沒帶參數的活動連結不再沿用
  const L = store.get('cpLinks', {}), k = kind === 'e' ? `e${cid}_t` : `${kind}${cid}`;
  if (L[k]) return L[k];
  const j = await cpApi('link', kind === 'e' ? { eventIds: [cid], subParam: `ev_${cid}` } : { productIds: [cid] }, btn);
  const u = j.data?.[0]?.shortenUrl;
  if (!u || !okDest(u)) throw new Error('酷澎沒有回傳可用的推廣連結（部分商品不開放分潤）');
  L[k] = u; store.set('cpLinks', L); markDirty(); return u;
}
// 推廣過的活動（複製活動連結或做串文時記下），點擊統計會列出
const cpEvFind = (eid) => (cp.res.events?.list || []).find((x) => x.id === eid) || store.get('cpPromoEv', {})[eid];
function cpPromoEv(ev) {
  if (!ev?.id) return;
  const M = store.get('cpPromoEv', {}), o = M[ev.id] || {};
  M[ev.id] = { id: ev.id, name: ev.name || o.name || '', banner: ev.banner || o.banner || '', start: ev.start || o.start || '', end: ev.end || o.end || '', first: o.first || new Date().toISOString(), at: new Date().toISOString() };
  store.set('cpPromoEv', M); markDirty();
}
const cpItem = (pid) => items.find((i) => i.id === `cp_${pid}`);
const cpFind = (pg, pid) => (cp.res[pg]?.list || []).find((p) => p.id === pid) || store.get('cpPromo', {})[pid];
// 記錄推廣過的酷澎商品（複製推廣連結或做串文時），點擊統計會列出這些商品
function cpPromo(p) {
  if (!p?.id) return;
  const M = store.get('cpPromo', {}), o = M[p.id] || {};
  M[p.id] = { id: p.id, name: p.name || o.name || '', price: p.price ?? o.price ?? 0, img: p.img || o.img || '', first: o.first || new Date().toISOString(), at: new Date().toISOString() };
  store.set('cpPromo', M); markDirty();
}

/* ---------- 商品卡片 ---------- */
function cpCard(p, pg) {
  const pid = esc(p.id);
  return `<article class="pc cp-pc">
    ${p.img ? `<img class="cp-img" src="${esc(p.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
    <div class="pc-top"><span>${p.rank ? `<span class="rk${p.rank <= 3 ? ' hot' : ''}">#${p.rank}</span> ` : ''}${p.cat ? `<span class="cat ${catClass(p.cat)}">${esc(p.cat)}</span>` : ''}</span>
      <span>${p.rocket ? '<span class="tag cp-rocket">火箭配送</span>' : ''}${p.free ? ' <span class="tag">免運</span>' : ''}</span></div>
    <h3>${esc(p.name)}</h3>
    <div class="pc-row"><b class="price">$${fmt(p.price)}</b>${p.first && p.first < p.price ? `<span class="muted sm">首購價 $${fmt(p.first)}</span>` : ''}</div>
    <div class="acts">
      <button type="button" data-act="cpCopy" data-p="${pg}" data-id="${pid}">複製推廣連結</button>
      <button type="button" data-act="cpThread" data-p="${pg}" data-id="${pid}">做串文</button>
      <button type="button" data-act="pubAdd" data-k="p" data-p="${pg}" data-id="${pid}">＋發布清單</button>
      <a class="btn-link" href="https://www.tw.coupang.com/products/${pid}" target="_blank" rel="noopener noreferrer">商品頁</a>
    </div>
  </article>`;
}
// 搜尋結果排序（只在網站上排，不會重新搜尋）
const CP_SORT = { rank: '酷澎排序', priceAsc: '價格低到高', priceDesc: '價格高到低', rocket: '火箭配送優先' };
const CP_SORT_FN = { rank: (a, b) => (a.rank || 999) - (b.rank || 999), priceAsc: (a, b) => a.price - b.price || a.rank - b.rank, priceDesc: (a, b) => b.price - a.price || a.rank - b.rank, rocket: (a, b) => (b.rocket - a.rocket) || a.rank - b.rank };
function cpList(pg, emptyMsg, sort) {
  const r = cp.res[pg];
  if (!r?.list?.length) return `<p class="empty">${emptyMsg}</p>`;
  const list = sort && CP_SORT_FN[sort] ? r.list.slice().sort(CP_SORT_FN[sort]) : r.list;
  return `<p class="hint">${esc(r.label || '')}｜${r.list.length} 件｜更新於 ${esc(fmtDT(r.at))}</p><div class="cards">${list.map((p) => cpCard(p, pg)).join('')}</div>`;
}
const cpErr = (el, e) => { el.innerHTML = `<div class="card err">${esc(e.message)}${e.status === 401 ? ' <a href="#settings">前往設定填存取碼</a>' : ''}</div>`; };

/* ---------- 各頁 ---------- */
function cpRender(pg) {
  const el = $(pg === 'cprep' ? '#statsBody' : `#${pg}Body`); if (!el) return;   // 分潤報表顯示在「點擊統計」頁
  if (pg === 'cpbest') {
    const r = cp.res.cpbest || {}, hc = cp.res.hotcats?.list || [];
    el.innerHTML = `<div class="card cp-form">
      <label>分類<select id="cpBestCat">
        <optgroup label="熱銷排行（各大類）">${Object.entries(CP_BEST).map(([k, v]) => `<option value="b${k}"${r.key === 'b' + k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</optgroup>
        ${hc.length ? `<optgroup label="熱門分類（即時排名）">${hc.map((c) => `<option value="h${esc(c.id)}"${r.key === 'h' + c.id ? ' selected' : ''}>${c.rank}. ${esc(c.name)}</option>`).join('')}</optgroup>` : ''}
      </select></label>
      <label>件數<select id="cpBestN">${[20, 50, 100].map((n) => `<option${(r.n || 50) === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <button type="button" class="pri" data-act="cpGo" data-p="cpbest">讀取排行</button>
      <button type="button" class="ghost" data-act="cpHotcats">更新熱門分類</button>
    </div><div id="cpbestOut">${cpList('cpbest', '選一個分類後按「讀取排行」。')}</div>`;
    if (!hc.length || cp.res.hotcats?.day !== cpToday()) ACT.cpHotcats(null, null, true);
  } else if (pg === 'cpsearch') {
    const r = cp.res.cpsearch || {}, recent = store.get('cpKw', []);
    el.innerHTML = `<div class="card cp-form">
      <label class="grow">關鍵字<input id="cpKw" type="search" maxlength="50" placeholder="例：保溫瓶、洗髮精" value="${esc(r.kw || '')}"></label>
      <button type="button" class="pri" data-act="cpGo" data-p="cpsearch">搜尋</button>
      <label>排序<select id="cpSort">${Object.entries(CP_SORT).map(([k, v]) => `<option value="${k}"${store.get('cpSort', 'rank') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      ${recent.length ? `<div class="cp-kws">${recent.map((k) => `<button type="button" class="ghost" data-act="cpKwPick" data-k="${esc(k)}">${esc(k)}</button>`).join('')}</div>` : ''}
      <p class="hint">每次最多 10 件（酷澎限制），依酷澎搜尋排序；每分鐘最多 50 次。</p>
    </div><div id="cpsearchOut">${cpList('cpsearch', '輸入關鍵字搜尋酷澎商品。', store.get('cpSort', 'rank'))}</div>`;
  } else if (pg === 'cpgold') {
    el.innerHTML = `<div class="card cp-form"><button type="button" class="pri" data-act="cpGo" data-p="cpgold">讀取今日特價</button><p class="hint">每日特價每天上午 7:30 更新。</p></div>
      <div id="cpgoldOut">${cpList('cpgold', '按「讀取今日特價」。')}</div>`;
    if (cp.res.cpgold?.day !== cpToday()) ACT.cpGo({ dataset: { p: 'cpgold' } });
  } else if (pg === 'cpevent') {
    const ev = cp.res.events?.list || [];
    el.innerHTML = `<div class="card cp-form"><button type="button" class="pri" data-act="cpEvents">更新活動清單</button></div>
      <div id="cpEvList">${ev.length ? `<div class="cp-evs">${ev.map((e) => `<div class="cp-ev${cp.res.cpevent?.eid === e.id ? ' on' : ''}">
        ${e.banner ? `<img class="cp-ban" src="${esc(e.banner)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <b>${esc(e.name)}</b><span class="muted sm">${e.count ? `${fmt(e.count)} 件商品` : ''}${e.start || e.end ? `｜${esc(e.start || '')}～${esc(e.end || '')}` : ''}</span>
        <div class="acts"><button type="button" class="pri" data-act="cpEvGo" data-id="${esc(e.id)}">看商品</button><button type="button" data-act="cpEvCopy" data-id="${esc(e.id)}">複製活動連結</button><button type="button" data-act="cpEvThread" data-id="${esc(e.id)}">做串文</button><button type="button" data-act="pubAdd" data-k="e" data-id="${esc(e.id)}">＋發布清單</button><a class="btn-link" href="https://pages.tw.coupang.com/f/${encodeURIComponent(e.id)}" target="_blank" rel="noopener noreferrer">活動頁</a></div>
      </div>`).join('')}</div>` : '<p class="empty">按「更新活動清單」。</p>'}</div>
      <div id="cpeventOut">${cp.res.cpevent ? cpList('cpevent', '這個活動目前沒有商品。') : ''}</div>`;
    if (!ev.length || cp.res.events?.day !== cpToday()) ACT.cpEvents(null, null, true);
  } else if (pg === 'cprep') cpRenderRep(el);
}

/* ---------- 點擊統計（酷澎分潤報表） ---------- */
const CP_RANGES = [['yday', '昨天'], ['7', '近 7 天'], ['30', '近 30 天'], ['month', '本月'], ['last', '上個月']];
function cpRangeDates(k) {
  const now = new Date(Date.now() + 8 * 3600e3), y = now.getUTCFullYear(), m = now.getUTCMonth(), d = (t) => cpYmd(new Date(t - 8 * 3600e3));
  if (k === 'yday') { const y = cpYmd(new Date(Date.now() - 864e5)); return [y, y]; }
  if (!['7', '30', 'month', 'last'].includes(String(k))) k = '30';   // 舊版存的範圍（例如「今天」）改用近 30 天
  if (k === 'month') return [d(Date.UTC(y, m, 1)), cpYmd(new Date())];
  if (k === 'last') return [d(Date.UTC(y, m - 1, 1)), d(Date.UTC(y, m, 0))];
  return [cpYmd(new Date(Date.now() - (Number(k) - 1) * 864e5)), cpYmd(new Date())];
}
function cpRenderRep(el) {
  const r = cp.res.rep, rk = r?.rk || '30', [da, db] = r ? [r.a, r.b] : cpRangeDates(rk);
  el.innerHTML = `<div class="card cp-form">
    <div class="tabs cat-tabs" role="tablist" aria-label="日期範圍">${CP_RANGES.map(([k, l]) => `<button type="button" role="tab" data-act="cpRange" data-r="${k}" aria-selected="${rk === k}">${l}</button>`).join('')}</div>
    <label>開始<input id="cpRepA" type="date" value="${esc(cpDash(da))}"></label>
    <label>結束<input id="cpRepB" type="date" value="${esc(cpDash(db))}"></label>
    <button type="button" class="pri" data-act="cpRep">查詢</button>
    <p class="hint">一次最多查 31 天。</p>
  </div><div id="cprepOut">${r ? cpRepHtml(r) : '<p class="loading">讀取酷澎報表中…</p>'}</div>`;
  $$('#cprepOut [data-h]').forEach((e) => { e.style.height = `${e.dataset.h}%`; });
  // 沒有資料或超過 30 分鐘沒更新：自動查一次
  if (!cp.repBusy && (!r || Date.now() - new Date(r.at) > 30 * 60e3)) { cp.repBusy = true; ACT.cpRep(null, null, !r ? '30' : rk === 'custom' ? '' : rk).finally(() => { cp.repBusy = false; }); }
}
// 每日點擊長條圖（沒有資料的日子補 0）
function cpChart(r) {
  const by = new Map((r.days || []).map((d) => [String(d.date), d])), days = [];
  for (let t = Date.UTC(+r.a.slice(0, 4), +r.a.slice(4, 6) - 1, +r.a.slice(6)), end = Date.UTC(+r.b.slice(0, 4), +r.b.slice(4, 6) - 1, +r.b.slice(6)); t <= end; t += 864e5) {
    const k = new Date(t).toISOString().slice(0, 10).replace(/-/g, ''), d = by.get(k) || {};
    days.push({ k, click: num(d.click), order: num(d.order), comm: num(d.commission) });
  }
  const max = Math.max(1, ...days.map((d) => d.click));
  return `<div class="card cp-chart-wrap"><h2 class="ch-h">每日點擊</h2><div class="cp-chart">${days.map((d) => `<div class="cp-col" title="${esc(cpDash(d.k))}：點擊 ${fmt(d.click)}、訂單 ${fmt(d.order)}、分潤 $${fmt(d.comm, 1)}">
      <span class="cp-v">${d.click || ''}</span><div class="cp-bar${d.order ? ' has' : ''}" data-h="${Math.round(d.click / max * 100)}"></div><span class="cp-d">${+d.k.slice(6)}</span></div>`).join('')}</div>
    <p class="hint">深色長條＝當天有訂單；滑鼠移到長條上可看當天訂單與分潤。</p></div>`;
}
// 點擊時間分布：酷澎報表只有日期、沒有時間，所以依星期統計（區間內每個星期幾的點擊合計與平均）
function cpWeek(r) {
  const wn = ['日', '一', '二', '三', '四', '五', '六'], sum = [0, 0, 0, 0, 0, 0, 0], cnt = [0, 0, 0, 0, 0, 0, 0], by = new Map((r.days || []).map((d) => [String(d.date), num(d.click)]));
  for (let t = Date.UTC(+r.a.slice(0, 4), +r.a.slice(4, 6) - 1, +r.a.slice(6)), end = Date.UTC(+r.b.slice(0, 4), +r.b.slice(4, 6) - 1, +r.b.slice(6)); t <= end; t += 864e5) {
    const w = new Date(t).getUTCDay(); cnt[w]++; sum[w] += by.get(new Date(t).toISOString().slice(0, 10).replace(/-/g, '')) || 0;
  }
  const all = sum.reduce((a, b) => a + b, 0); if (!all || cnt.filter(Boolean).length < 2) return '';
  const avg = sum.map((v, k) => (cnt[k] ? v / cnt[k] : 0)), mx = Math.max(...avg), pk = avg.indexOf(mx), order = [1, 2, 3, 4, 5, 6, 0];
  const wd = [1, 2, 3, 4, 5].reduce((t, k) => t + sum[k], 0), we = sum[0] + sum[6];
  return `<div class="card cp-chart-wrap"><h2 class="ch-h">點擊時間分布 <span class="muted sm">依星期</span></h2>
    <p class="ch-kpi sm muted">最多人點 <b>星期${wn[pk]}</b>（平均每天 ${fmt(mx, 1)} 次）· 平日 <b>${fmt(wd)}</b> 次 · 週末 <b>${fmt(we)}</b> 次</p>
    <div class="cp-chart cp-week">${order.map((k) => `<div class="cp-col" title="星期${wn[k]}：合計 ${fmt(sum[k])} 次，${cnt[k]} 天，平均每天 ${fmt(avg[k], 1)} 次">
      <span class="cp-v">${sum[k] || ''}</span><div class="cp-bar${k === pk ? ' has' : ''}" data-h="${mx ? Math.round(avg[k] / mx * 100) : 0}"></div><span class="cp-d">${wn[k]}</span></div>`).join('')}</div>
    <p class="hint">長條高度＝平均每天點擊（區間內各星期天數不同）；數字＝合計。酷澎報表只提供日期、沒有點擊的時刻，所以無法分到小時。</p></div>`;
}
function cpRepHtml(r) {
  const days = r.days || [], sum = (k) => days.reduce((t, d) => t + num(d[k]), 0);
  const tiles = [['點擊', fmt(sum('click'))], ['訂單', fmt(sum('order'))], ['取消', fmt(sum('cancel'))], ['業績', `$${fmt(sum('gmv'))}`], ['實際佣金', `$${fmt(sum('commission'), 1)}`]];
  const view = store.get('cpRepView', 'table'), promo = store.get('cpPromo', {});
  // 只列這段期間有點擊或訂單的商品（跟著日期篩選）；舊報表沒有商品點擊資料時，沿用推廣過的商品顯示 0
  const pclk = r.pclk || {}, seen = new Set((r.prods || []).map((p) => String(p.id)));
  const nm = (id) => promo[id] || cpFind('cpsearch', id) || cpFind('cpbest', id) || cpFind('cpgold', id) || cpFind('cpevent', id) || {};
  const prods = [...(r.prods || []).map((p) => ({ ...p, clicks: pclk[p.id] || 0, img: promo[p.id]?.img || '', price: promo[p.id]?.price, name: p.name || promo[p.id]?.name || '' })),
    ...(r.pclk ? Object.keys(pclk).filter((id) => !seen.has(id)).map((id) => { const x = nm(id); return { id, name: x.name || '', img: x.img || '', price: x.price, clicks: pclk[id], orders: 0, qty: 0, gmv: 0, comm: 0, rate: 0, none: true }; })
      : Object.values(promo).filter((x) => !seen.has(String(x.id))).map((x) => ({ id: x.id, name: x.name, img: x.img, price: x.price, clicks: 0, orders: 0, qty: 0, gmv: 0, comm: 0, rate: 0, none: true })))]
    .sort((p, q) => q.comm - p.comm || q.orders - p.orders || q.clicks - p.clicks);
  const idle = r.pclk ? Object.keys(promo).filter((id) => !seen.has(id) && !pclk[id]).length : 0;
  const rateTxt = (p) => p.fixed ? `固定 $${fmt(p.fixed, 1)}` : `${fmt(p.rate, 1)}%`;
  const kv = (pairs) => `<dl class="cp-kv">${pairs.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const prodCards = () => `<div class="cards">${prods.map((p) => `<div class="pc cp-sc${p.none ? ' cp-none' : ''}">
    <div class="cp-sc-top">${p.img ? `<img class="cp-sc-img" src="${esc(p.img)}" alt="" loading="lazy">` : ''}<div class="cp-sc-t"><h3>${esc(p.name || `商品 ${p.id}`)}</h3>${p.price ? `<span class="muted sm">售價 $${fmt(p.price)}</span>` : ''}</div><span class="cp-sc-c"><small>實際佣金</small><b class="cp-sc-big">$${fmt(p.comm, 1)}</b></span></div>
    ${p.none ? `<p class="muted sm cp-sc-no">${r.pclk ? `點擊 ${fmt(p.clicks)}・` : ''}這段期間沒有訂單</p>` : kv([...(r.pclk ? [['點擊', fmt(p.clicks)]] : []), ['訂單', fmt(p.orders)], ['件數', fmt(p.qty)], ['業績', `$${fmt(p.gmv)}`], ['分潤率', rateTxt(p)]])}
    <div class="acts"><button type="button" data-act="cpThread" data-p="promo" data-id="${esc(p.id)}">做串文</button><button type="button" data-act="cpReply" data-k="p" data-id="${esc(p.id)}">寫貼文＋回覆</button><button type="button" data-act="cpCopy" data-p="promo" data-id="${esc(p.id)}">複製推廣連結</button><a class="btn-link" href="https://www.tw.coupang.com/products/${esc(p.id)}" target="_blank" rel="noopener noreferrer">商品頁</a></div></div>`).join('')}</div>`;
  const dayCards = () => `<div class="cards">${days.slice().reverse().map((d) => `<div class="pc cp-sc"><div class="pc-row"><h3>${esc(cpDash(String(d.date)))}</h3><span class="cp-sc-c"><small>實際佣金</small><b class="cp-sc-big">$${fmt(num(d.commission), 1)}</b></span></div>${kv([['曝光', fmt(num(d.impression))], ['點擊', fmt(num(d.click))], ['訂單', fmt(num(d.order))], ['取消', fmt(num(d.cancel))], ['業績', `$${fmt(num(d.gmv))}`]])}</div>`).join('')}</div>`;
  const viewTabs = `<div class="tabs cp-view" role="tablist" aria-label="顯示方式">${[['table', '表格'], ['card', '卡片']].map(([k, l]) => `<button type="button" role="tab" data-act="cpRepView" data-v="${k}" aria-selected="${view === k}">${l}</button>`).join('')}</div>`;
  return `<p class="hint">${esc(cpDash(r.a))}～${esc(cpDash(r.b))}｜更新於 ${esc(fmtDT(r.at))}</p>
    <div class="cp-tiles">${tiles.map(([k, v]) => `<div class="card cp-tile"><span class="muted sm">${k}</span><b>${v}</b></div>`).join('')}</div>
    ${cpChart(r)}
    ${cpWeek(r)}
    <div class="cp-h2"><h2>各商品成效</h2>${viewTabs}</div>
    ${prods.length && view === 'card' ? prodCards() : prods.length ? `<div class="tw"><table><thead><tr><th>商品</th>${r.pclk ? '<th>點擊</th>' : ''}<th>訂單</th><th>件數</th><th>業績</th><th>分潤率</th><th>實際佣金</th><th>貼文</th></tr></thead><tbody>
      ${prods.map((p) => `<tr${p.none ? ' class="cp-none"' : ''}><td>${esc(p.name || `商品 ${p.id}`)}</td>${r.pclk ? `<td>${fmt(p.clicks)}</td>` : ''}<td>${fmt(p.orders)}</td><td>${fmt(p.qty)}</td><td>$${fmt(p.gmv)}</td><td>${p.none ? '—' : rateTxt(p)}</td><td><b>${fmt(p.comm, 1)}</b></td><td class="cp-tacts"><button type="button" data-act="cpThread" data-p="promo" data-id="${esc(p.id)}">做串文</button><button type="button" data-act="cpReply" data-k="p" data-id="${esc(p.id)}">寫貼文＋回覆</button></td></tr>`).join('')}
    </tbody></table></div>` : `<p class="empty">${r.pclk ? '這段期間沒有商品點擊或訂單。' : '這段期間沒有訂單，也還沒有推廣過的酷澎商品（在酷澎各頁按「複製推廣連結」或「做串文」後，商品會列在這裡）。'}</p>`}
    ${idle ? `<p class="hint">另有 ${idle} 件推廣過的商品這段期間沒有點擊與訂單。</p>` : ''}
    ${cpEvRepHtml(r, view, kv)}
    <h2>每日明細</h2>
    ${days.length && view === 'card' ? dayCards() : days.length ? `<div class="tw"><table><thead><tr><th>日期</th><th>曝光</th><th>點擊</th><th>訂單</th><th>取消</th><th>業績</th><th>實際佣金</th></tr></thead><tbody>
      ${days.slice().reverse().map((d) => `<tr><td>${esc(cpDash(String(d.date)))}</td><td>${fmt(num(d.impression))}</td><td>${fmt(num(d.click))}</td><td>${fmt(num(d.order))}</td><td>${fmt(num(d.cancel))}</td><td>$${fmt(num(d.gmv))}</td><td>$${fmt(num(d.commission), 1)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="empty">這段期間沒有資料。</p>'}`;
}
// 活動成效：報表裡有訂單的活動＋推廣過但這段期間沒訂單的活動（顯示 0）
function cpEvRepHtml(r, view, kv) {
  const promo = store.get('cpPromoEv', {}), seen = new Set((r.evs || []).map((e) => String(e.id)));
  const live = (id) => (cp.res.events?.list || []).find((x) => String(x.id) === String(id));
  const evs = [...(r.evs || []).map((e) => ({ ...live(e.id), ...promo[e.id], ...e, name: promo[e.id]?.name || live(e.id)?.name || `活動 ${e.id}`, none: !e.orders && !e.clicks })),
    ...Object.values(promo).filter((e) => !seen.has(String(e.id))).sort((x, y) => String(y.at).localeCompare(String(x.at))).map((e) => ({ ...e, clicks: 0, orders: 0, qty: 0, gmv: 0, comm: 0, none: true }))];
  const head = '<h2>活動成效</h2>';
  if (!evs.length) return head + '<p class="empty">還沒有推廣過的酷澎活動（在「酷澎活動」頁按「複製活動連結」或「做串文」後，活動會列在這裡）。</p>';
  const note = '<p class="hint">活動的點擊、訂單與佣金依酷澎報表記錄的活動頁與活動連結的追蹤參數統計。</p>';
  if (view === 'card') return head + `<div class="cards">${evs.map((e) => `<div class="pc cp-sc${e.none ? ' cp-none' : ''}">
    ${e.banner ? `<img class="cp-ban" src="${esc(e.banner)}" alt="" loading="lazy">` : ''}
    <div class="cp-sc-top"><div class="cp-sc-t"><h3>${esc(e.name)}</h3>${e.start || e.end ? `<span class="muted sm">${esc(e.start || '')}～${esc(e.end || '')}</span>` : ''}</div><span class="cp-sc-c"><small>實際佣金</small><b class="cp-sc-big">$${fmt(e.comm, 1)}</b></span></div>
    ${e.none ? '<p class="muted sm cp-sc-no">這段期間沒有點擊與訂單</p>' : kv([['點擊', fmt(e.clicks || 0)], ['訂單', fmt(e.orders)], ['件數', fmt(e.qty)], ['業績', `${fmt(e.gmv)}`]])}
    <div class="acts"><button type="button" data-act="cpEvThread" data-id="${esc(e.id)}">做串文</button><button type="button" data-act="cpReply" data-k="e" data-id="${esc(e.id)}">寫貼文＋回覆</button><button type="button" data-act="cpEvCopy" data-id="${esc(e.id)}">複製活動連結</button><a class="btn-link" href="https://pages.tw.coupang.com/f/${encodeURIComponent(e.id)}" target="_blank" rel="noopener noreferrer">活動頁</a></div></div>`).join('')}</div>` + note;
  return head + `<div class="tw"><table><thead><tr><th>活動</th><th>點擊</th><th>訂單</th><th>件數</th><th>業績</th><th>實際佣金</th><th>貼文</th></tr></thead><tbody>
    ${evs.map((e) => `<tr${e.none ? ' class="cp-none"' : ''}><td>${esc(e.name)}</td><td>${fmt(e.clicks || 0)}</td><td>${fmt(e.orders)}</td><td>${fmt(e.qty)}</td><td>$${fmt(e.gmv)}</td><td><b>${fmt(e.comm, 1)}</b></td><td class="cp-tacts"><button type="button" data-act="cpEvThread" data-id="${esc(e.id)}">做串文</button><button type="button" data-act="cpReply" data-k="e" data-id="${esc(e.id)}">寫貼文＋回覆</button></td></tr>`).join('')}
  </tbody></table></div>` + note;
}
// 把報表裡各商品的實際成效寫回商品分析的酷澎商品
function cpApplyRep(prods) {
  let n = 0;
  for (const p of prods) {
    const i = cpItem(p.id); if (!i) continue;
    i.actual = { ...(i.actual || {}), orders: p.orders, commission: Math.round(p.comm * 10) / 10 };
    if (!p.fixed && p.rate > 0) { i.base = p.rate; i.cp = { ...(i.cp || {}), realRate: true }; }
    i.cp = { ...(i.cp || {}), repAt: new Date().toISOString() };
    rescore(i); n++;
  }
  if (n) save.i();
  return n;
}

/* ---------- 動作 ---------- */
Object.assign(ACT, {
  async cpGo(b) {
    const pg = b.dataset.p, out = $(`#${pg}Out`), btn = b.tagName ? b : null;
    try {
      if (pg === 'cpbest') {
        const key = b.key || $('#cpBestCat')?.value || 'b1004', n = b.n || +$('#cpBestN')?.value || 50, c = key.slice(1);
        const j = key[0] === 'h' ? await cpApi('hot', { categoryId: c, limit: n }, btn) : await cpApi('best', { categoryId: c, limit: n }, btn);
        const name = key[0] === 'h' ? (cp.res.hotcats?.list || []).find((x) => String(x.id) === c)?.name : CP_BEST[c];
        cp.res.cpbest = { key, n, label: `${key[0] === 'h' ? '熱門分類' : '熱銷排行'}：${name || c}`, at: j.at, list: (j.data || []).map(cpProd).map((p, k) => ({ ...p, rank: p.rank || k + 1 })) };
      } else if (pg === 'cpsearch') {
        const kw = (b.kw || $('#cpKw')?.value || '').trim(); if (!kw) { if (b.quiet) return; $('#cpKw').focus(); toast('請輸入關鍵字'); return; }
        const j = await cpApi('search', { keyword: kw }, btn);
        cp.res.cpsearch = { kw, label: `搜尋：${kw}`, at: j.at, list: (j.data?.productData || []).map(cpProd).map((p, k) => ({ ...p, rank: p.rank || k + 1 })) };
        if (!b.quiet) store.set('cpKw', [kw, ...store.get('cpKw', []).filter((x) => x !== kw)].slice(0, 8));
      } else if (pg === 'cpgold') {
        if (out && !b.quiet) out.innerHTML = '<div class="card loading">讀取中…</div>';
        const j = await cpApi('goldbox', {}, btn);
        cp.res.cpgold = { day: cpToday(), label: `每日特價（${cpToday()}）`, at: j.at, list: (j.data || []).map(cpProd) };
      }
      cpSave(); cpRenderSafe(pg, b.quiet);
    } catch (e) { if (b.quiet) throw e; if (out) cpErr(out, e); }
  },
  cpKwPick(b) { $('#cpKw').value = b.dataset.k; ACT.cpGo({ dataset: { p: 'cpsearch' }, tagName: '' }); },
  async cpHotcats(b, _e, quiet) {
    try {
      const j = await cpApi('hotcats', { top: 50 }, b);
      cp.res.hotcats = { day: cpToday(), list: (j.data || []).map((c) => ({ id: String(c.categoryId), name: String(c.categoryName || ''), rank: num(c.rank) })) };
      cpSave(); if (location.hash === '#cpbest') cpRender('cpbest');
      if (!quiet) toast('熱門分類已更新');
    } catch (e) { if (!quiet) toast(e.message); }
  },
  async cpEvents(b, _e, quiet) {
    try {
      const j = await cpApi('events', { limit: 30 }, b);
      cp.res.events = { day: cpToday(), list: (j.data || []).map((e) => ({ id: String(e.eventId), name: String(e.eventName || '').slice(0, 80), banner: safeUrl(e.bannerImageUrl), count: num(e.productCount), start: String(e.startDate || '').slice(0, 10), end: String(e.endDate || '').slice(0, 10) })) };
      cpSave(); if (location.hash === '#cpevent') cpRender('cpevent');
    } catch (e) { if (!quiet) toast(e.message); else { const el = $('#cpEvList'); if (el && !cp.res.events?.list?.length) cpErr(el, e); } }
  },
  async cpEvGo(b) {
    const eid = b.dataset.id, ev = (cp.res.events?.list || []).find((x) => x.id === eid), out = $('#cpeventOut');
    try {
      const j = await cpApi('eventProducts', { eventId: eid, limit: 100 }, b);
      cp.res.cpevent = { eid, label: `活動：${ev?.name || eid}`, at: j.at, list: (j.data || []).map(cpProd).map((p, k) => ({ ...p, rank: p.rank || k + 1 })) };
      cpSave(); cpRenderSafe('cpevent', b.quiet); if (!b.quiet) $('#cpeventOut')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { if (b.quiet) throw e; if (out) cpErr(out, e); }
  },
  async cpEvCopy(b) { const ev = cpEvFind(b.dataset.id); try { copy(await cpLink('e', b.dataset.id, b), b); cpPromoEv(ev); } catch (e) { toast(e.message); } },
  async cpEvThread(b) { const ev = cpEvFind(b.dataset.id); try { const u = await cpLink('e', b.dataset.id, b); cpPromoEv(ev); toThread(u, ev ? `酷澎活動：${ev.name}` : ''); } catch (e) { toast(e.message); } },
  async cpCopy(b) { const p = cpFind(b.dataset.p, b.dataset.id); try { copy(await cpLink('p', b.dataset.id, b), b); cpPromo(p); } catch (e) { toast(e.message); } },
  async cpThread(b) { const p = cpFind(b.dataset.p, b.dataset.id); try { const u = await cpLink('p', b.dataset.id, b); cpPromo(p); toThread(u, p ? `商品：${p.name}` : ''); } catch (e) { toast(e.message); } },
  cpReply(b) {
    const k = b.dataset.k === 'e' ? 'e' : 'p', id = b.dataset.id;
    const x = k === 'e' ? (cpEvFind(id) || { id, name: (cp.res.rep?.evs || []).find((e) => String(e.id) === String(id))?.name }) : (store.get('cpPromo', {})[id] || (cp.res.rep?.prods || []).find((q) => String(q.id) === String(id)) || { id });
    const name = x?.name || (k === 'e' ? `活動 ${id}` : `商品 ${id}`), period = k === 'e' && (x?.start || x?.end) ? `${x.start || ''}～${x.end || ''}` : '';
    // 找網站產生過的原貼文（串文發布／趨勢貼文用同一個推廣連結）
    const L = store.get('cpLinks', {}), links = [L[k === 'e' ? `e${id}_t` : `p${id}`], L[`${k}${id}`]].filter(Boolean);
    const it = items.filter((i) => i.thread?.post1 && links.includes(i.aff)).sort((a, c) => String(c.thread.at || c.createdAt).localeCompare(String(a.thread.at || a.createdAt)))[0];
    const d = $('#dlg'); d._reply = { k, id, name, period };
    // 模板預設用之前那篇貼文的模板（串文發布做的），沒有就用上次選的
    const ot = it?.thread?.template, tp = ['A', 'C', 'D', 'E', 'F'].includes(ot) ? ot : store.get('cpRpTpl', store.get('thTpl', ''));
    d.innerHTML = `<div class="dlg-head"><h2>寫貼文＋回覆</h2><button type="button" data-act="closeDlg" aria-label="關閉">✕</button></div>
      <p class="hint">${esc(name)}｜產生一則新貼文，和這則貼文的回覆；回覆裡請自己引用 Threads 上之前發過的貼文（之前那篇有連結），兩則都不放分潤連結。</p>
      <label>之前發過的貼文（${it ? '網站產生過的，可修改' : '找不到網站產生過的貼文，可貼上 Threads 上的原文，讓新貼文換個角度'}）<textarea id="cpRpPost" rows="5" maxlength="1500"></textarea></label>
      <label>串文模板<select id="cpRpTpl">${Object.entries(TH_TPL).map(([v, t]) => `<option value="${v}"${tp === v ? ' selected' : ''}>${esc(t[0])}</option>`).join('')}</select></label>
      <p class="hint">模板和「串文發布」一樣；不用上傳圖片，價格、評價數這些數字只會用「之前發過的貼文」裡有的。</p>
      <label>想寫的方向（選填）<input id="cpRpDir" maxlength="300" placeholder="例：活動剩最後兩天、適合小套房、回答大家常問的問題"></label>
      <div class="tabs cat-tabs">${['再提醒一次', '活動快結束了', '適合誰', '常見問題'].map((t) => `<button type="button" data-act="cpRpDir" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <div class="btns"><button type="button" class="pri" data-act="cpRpGo">產生貼文＋回覆</button><button type="button" class="ghost" data-act="closeDlg">關閉</button></div>
      <div id="cpRpOut"></div>`;
    $('#cpRpPost').value = it?.thread?.post1 || '';
    if (!d.open) d.showModal();
  },
  cpRpDir(b) { const i = $('#cpRpDir'); if (!i) return; i.value = b.dataset.t; i.focus(); i.setSelectionRange(i.value.length, i.value.length); },
  async cpRpGo(b) {
    const d = $('#dlg'), r = d._reply, out = $('#cpRpOut'); if (!r || !out) return;
    out.innerHTML = '<p class="loading">AI 產生中…</p>';
    try {
      const tpl = $('#cpRpTpl')?.value || '';
      const q = { kind: r.k, name: r.name, period: r.period, post: $('#cpRpPost').value.trim(), dir: $('#cpRpDir').value.trim(), mall: 'coupang', tpl };
      // AI 忙碌逾時（504）自動再試一次
      const j = await ai('thread_reply', q, b).catch((e) => { if (e.status !== 504) throw e; out.innerHTML = '<p class="loading">AI 回應較慢，自動重新產生中…</p>'; return ai('thread_reply', q, b); });
      const v = j.json || looseJSON(j.text), clean = (x) => thNoAff(thClean(String(x ?? ''))).replace(/https?:\/\/\S+/g, '').trim();
      // 沒有截圖：模板 D 的時效括號不寫「截圖」
      const post = clean(v?.post).replace(/[（(]\s*\d{1,2}\/\d{1,2}\s*截圖[，,、]\s*/g, '（'), reply = clean(v?.reply), tu = ['A', 'C', 'D', 'E', 'F'].includes(tpl) ? tpl : (['A', 'C', 'D', 'E', 'F'].includes(v?.template) ? v.template : 'A');
      const warn = (Array.isArray(v?.warnings) ? v.warnings : []).map((x) => String(x ?? '').trim().slice(0, 200)).filter(Boolean).slice(0, 8);
      if (!post || !reply) throw new Error('AI 回傳的格式不完整，請再按一次「產生貼文＋回覆」');
      out.innerHTML = `${warn.length ? `<div class="th-warn"><b>⚠️ 發文前請確認</b><ul>${warn.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}<div class="cp-rp"><h3>① 新貼文 <span class="th-tpl">模板 ${esc(thTplName(tu))}</span></h3><textarea id="cpRp0" rows="7"></textarea><div class="acts"><button type="button" data-act="cpRpCopy" data-n="0">複製貼文</button></div></div>
        <div class="cp-rp"><h3>② 貼文的回覆（引用之前的貼文）</h3><textarea id="cpRp1" rows="3"></textarea><div class="acts"><button type="button" data-act="cpRpCopy" data-n="1">複製回覆</button></div>
        <p class="hint">發完新貼文後，在底下回覆：貼上這段文字，再用 Threads 的「引用」附上你之前發過的那篇。不滿意可以再按一次「產生貼文＋回覆」。</p></div>`;
      $('#cpRp0').value = post; $('#cpRp1').value = reply;
    } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  },
  cpRpCopy(b) { copy($(`#cpRp${b.dataset.n}`)?.value.trim(), b); },
  cpRepView(b) {
    store.set('cpRepView', b.dataset.v);
    const o = $('#cprepOut'); if (!o || !cp.res.rep) return;
    o.innerHTML = cpRepHtml(cp.res.rep);
    $$('#cprepOut [data-h]').forEach((e) => { e.style.height = `${e.dataset.h}%`; });
  },
  cpRange(b) { const [a, z] = cpRangeDates(b.dataset.r); $('#cpRepA').value = cpDash(a); $('#cpRepB').value = cpDash(z); return ACT.cpRep(null, null, b.dataset.r); },
  async cpRep(b, _e, rk) {
    let a = ($('#cpRepA')?.value || '').replace(/-/g, ''), z = ($('#cpRepB')?.value || '').replace(/-/g, '');
    if (rk && !CP_RANGES.some(([k]) => k === rk)) rk = '30';   // 舊版存的範圍（例如「今天」）
    if (rk) [a, z] = cpRangeDates(rk);
    if (b?.a) [a, z] = [b.a, b.z];
    const out = $('#cprepOut');
    if (!a || !z || a > z) { toast('請選擇正確的日期區間'); return; }
    if ((new Date(cpDash(z)) - new Date(cpDash(a))) / 864e5 > 30) { toast('一次最多查 31 天'); return; }
    try {
      // 每次查詢都直接跟酷澎拿最新資料（不用伺服器的快取），統計才會和酷澎後台一致
      const fresh = true;
      const c = await cpApi('commission', { startDate: a, endDate: z, fresh }, b);
      const orders = [], clicks = [];
      for (let pg = 0; pg < 5; pg++) {
        const o = await cpApi('orders', { startDate: a, endDate: z, page: pg, fresh }, b);
        orders.push(...(o.data || [])); if ((o.data || []).length < 1000) break;
      }
      // 酷澎的總表（commission）點擊數常是 0，實際點擊要看點擊報表（clicks）；失敗就沿用總表
      let clickOk = true;
      try { for (let pg = 0; pg < 5; pg++) { const o = await cpApi('clicks', { startDate: a, endDate: z, page: pg, fresh }, b); clicks.push(...(o.data || [])); if ((o.data || []).length < 1000) break; } } catch { clickOk = false; }
      const m = new Map();
      for (const o of orders) {
        const id = String(o.productId || ''); if (!id) continue;
        const x = m.get(id) || { id, name: String(o.productName || '').slice(0, 160), cat: String(o.categoryName || ''), orders: 0, qty: 0, gmv: 0, comm: 0, rate: 0, fixed: 0 };
        x.orders++; x.qty += num(o.quantity); x.gmv += num(o.gmv); x.comm += num(o.commission);
        if (o.commissionRateType === 'FIXED') x.fixed = num(o.fixedAmount); else if (num(o.commissionRate)) x.rate = num(o.commissionRate);
        m.set(id, x);
      }
      const prods = [...m.values()].sort((p, q) => q.comm - p.comm);
      // 活動：連結帶的追蹤參數 ev_活動ID，或酷澎記錄的頁面類型 600（活動頁）＋活動 ID → 每個活動的點擊、訂單與佣金
      const evOf = (o) => (String(o.subParam || '').match(/^ev_(\d+)$/) || [])[1] || (String(o.addtag) === '600' && /^\d+$/.test(String(o.ctag || '')) ? String(o.ctag) : '');
      const em = new Map(), evRow = (eid) => em.get(eid) || { id: eid, clicks: 0, orders: 0, qty: 0, gmv: 0, comm: 0 };
      for (const k of clicks) { const eid = evOf(k); if (!eid) continue; const x = evRow(eid); x.clicks += num(k.click); em.set(eid, x); }
      for (const o of orders) {
        const eid = evOf(o); if (!eid) continue;
        const x = evRow(eid);
        x.orders++; x.qty += num(o.quantity); x.gmv += num(o.gmv); x.comm += num(o.commission); em.set(eid, x);
      }
      // 每日點擊改用點擊報表的加總
      const days = (c.data || []).map((d) => ({ ...d }));
      if (clickOk) {
        const cm = new Map(); for (const k of clicks) cm.set(String(k.date), (cm.get(String(k.date)) || 0) + num(k.click));
        for (const d of days) d.click = cm.get(String(d.date)) || 0;
        for (const [dt, n] of cm) if (!days.some((d) => String(d.date) === dt)) days.push({ date: dt, click: n, impression: 0, order: 0, cancel: 0, gmv: 0, commission: 0 });
      }
      // 商品點擊：點擊報表 addtag 400＝商品頁，ctag＝商品 ID
      const pclk = {}; if (clickOk) for (const k of clicks) if (String(k.addtag) === '400' && /^\d+$/.test(String(k.ctag || ''))) pclk[k.ctag] = (pclk[k.ctag] || 0) + num(k.click);
      const evs = [...em.values()].sort((p, q) => q.comm - p.comm || q.clicks - p.clicks);
      cp.res.rep = { rk: rk || 'custom', a, b: z, at: c.at, days: days.sort((p, q) => String(p.date).localeCompare(String(q.date))), prods, evs, pclk: clickOk ? pclk : null };
      cpSave();
      cpApplyRep(prods);   // 之前加入清單的酷澎商品仍會更新實際成效
      cpRenderSafe('cprep', b?.quiet);
    } catch (e) { if (b?.quiet) throw e; if (out) cpErr(out, e); }
  },
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'cpSort') { store.set('cpSort', e.target.value); const o = $('#cpsearchOut'); if (o) o.innerHTML = cpList('cpsearch', '輸入關鍵字搜尋酷澎商品。', e.target.value); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'cpKw') { e.preventDefault(); ACT.cpGo({ dataset: { p: 'cpsearch' }, tagName: '' }); }
});

// 已加入的酷澎商品套用目前的預估分潤率
if (applyCpRate()) save.i();
for (const k of Object.keys(CP_PAGES)) { VIEWS.push(k); RENDER[k] = () => cpRender(k); }

// 背景更新時，正在輸入的頁面先不重畫（避免打字打到一半被清掉）
function cpRenderSafe(pg, quiet) {
  const el = $(pg === 'cprep' ? '#statsBody' : `#${pg}Body`);
  if (quiet && el?.contains(document.activeElement) && document.activeElement.matches('input,select,textarea')) return;
  cpRender(pg);
}
// 開啟網站時自動更新一次所有酷澎資料：熱門分類、熱銷排行、每日特價、活動、上次的搜尋與活動商品、分潤報表
async function cpRefreshAll() {
  if (cp.autoDone) return; cp.autoDone = true;
  const q = { tagName: '', quiet: true }, fail = [];
  const run = async (name, f) => { try { await f(); } catch (e) { fail.push(name); } };
  cp.repBusy = true;   // 避免點擊統計頁同時自己再查一次
  try {
    await run('熱門分類', () => ACT.cpHotcats(null, null, true));
    await run('熱銷排行', () => ACT.cpGo({ ...q, dataset: { p: 'cpbest' }, key: cp.res.cpbest?.key, n: cp.res.cpbest?.n }));
    await run('每日特價', () => ACT.cpGo({ ...q, dataset: { p: 'cpgold' } }));
    await run('活動', () => ACT.cpEvents(null, null, true));
    if (cp.res.cpsearch?.kw) await run('搜尋', () => ACT.cpGo({ ...q, dataset: { p: 'cpsearch' }, kw: cp.res.cpsearch.kw }));
    if (cp.res.cpevent?.eid) await run('活動商品', () => ACT.cpEvGo({ ...q, dataset: { id: cp.res.cpevent.eid } }));
    const r = cp.res.rep;
    await run('分潤報表', () => (r && r.rk === 'custom' ? ACT.cpRep({ ...q, a: r.a, z: r.b }) : ACT.cpRep(q, null, r?.rk || '30')));
  } finally { cp.repBusy = false; }
  toast(fail.length ? `酷澎資料已更新（${fail.join('、')} 更新失敗）` : '酷澎商品與報表已自動更新');
}
if (document.readyState === 'complete') setTimeout(cpRefreshAll, 300); else window.addEventListener('load', () => setTimeout(cpRefreshAll, 300));
// 「點擊統計」改為顯示酷澎報表（橋接頁已停用）
RENDER.stats = () => cpRender('cprep');

// 寫貼文＋回覆：模板選單記住選擇
document.addEventListener('change', (e) => { if (e.target.id === 'cpRpTpl') store.set('cpRpTpl', e.target.value); });
