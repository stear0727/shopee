/* ---------- 發布清單：勾選商品／活動加入清單，設定時間，時間到自動產生串文並發到 Threads ----------
 * 時間到由擴充功能叫醒：擴充功能用 Chrome 的定時器（電腦與 Chrome 要開著），時間到開啟本站 ?run=ID#publist，
 * 這頁產生串文後交給擴充功能，照「自動發布到 Threads」的流程填好兩則並按發佈。
 * 沒有圖片：AI 只依補充說明寫（商品名稱、活動期間等），數字不會亂編。
 * 使用者要求：發布清單不帶入價格，串文也不寫價格。 */
const PUB_ST = { wait: '未排程', sched: '已排程', gen: '產生串文中', sent: '發布中', posted: '已發布', fail: '失敗' };
// 舊資料的補充說明裡有「價格：」那行就拿掉
const pubNoPrice = (t) => String(t || '').split('\n').filter((x) => !/^\s*價格[：:]/.test(x)).join('\n');
const pubList = () => store.get('pubList', []).map((r) => (/^\s*價格[：:]/m.test(r.note || '') ? { ...r, note: pubNoPrice(r.note) } : r));
/* ---------- 雲端同步：手機排好、按同步，發文電腦自動接手 ----------
 * 每筆有修改時間 mt，合併時取較新的；刪除留下 pubTomb，避免被別台的舊資料加回來。
 * 發文電腦（pubHost）：只有這台會交給擴充功能排定時器，並每分鐘檢查雲端有沒有新資料。 */
const pubHash = (r) => { const { mt, ...x } = r; return hashStr(JSON.stringify(x)); };
let pubUpT = 0;
function pubSave(L) {
  const prev = new Map(store.get('pubList', []).map((r) => [r.id, r])), now = Date.now(), tomb = store.get('pubTomb', {});
  let ch = false;
  for (const r of L) { const p = prev.get(r.id); if (!p || pubHash(p) !== pubHash(r)) { r.mt = now; ch = true; } else if (!r.mt) r.mt = p.mt || now; prev.delete(r.id); }
  for (const id of prev.keys()) { tomb[id] = now; ch = true; }
  store.set('pubList', L); store.set('pubTomb', tomb);
  if (!ch) return;
  markDirty();
  // 發文電腦沒有人在按同步：狀態（發布中、已發布、失敗）自動傳回雲端，手機才看得到
  if (pubIsHost()) { clearTimeout(pubUpT); pubUpT = setTimeout(() => syncNow(), 1500); }
}
const pubDev = () => { let d = store.get('pubDev', ''); if (!d) { d = 'dev_' + uid(); store.set('pubDev', d); } return d; };
const pubHost = () => store.get('pubHost', null);
const pubIsHost = () => pubExt() && !thMobile() && pubHost()?.id === pubDev();
function pubSyncData() { return { list: store.get('pubList', []), tomb: store.get('pubTomb', {}), host: pubHost() }; }
function pubSyncMerge(rp) {
  if (!rp || typeof rp !== 'object') return false;
  let ch = false;
  const tomb = store.get('pubTomb', {});
  for (const [id, t] of Object.entries(rp.tomb || {})) if (!(tomb[id] >= t)) { tomb[id] = t; ch = true; }
  const map = new Map(store.get('pubList', []).map((r) => [r.id, r]));
  for (const ri of Array.isArray(rp.list) ? rp.list : []) {
    if (!ri?.id) continue;
    const li = map.get(ri.id);
    if (!li) { if (!(tomb[ri.id] >= (ri.mt || 0))) { map.set(ri.id, ri); ch = true; } }
    else if ((ri.mt || 0) > (li.mt || 0)) { map.set(ri.id, ri); ch = true; }
  }
  for (const [id, t] of Object.entries(tomb)) { const r = map.get(id); if (r && (r.mt || 0) <= t) { map.delete(id); ch = true; } }
  const old = Date.now() - 30 * 864e5; for (const id in tomb) if (tomb[id] < old) delete tomb[id];
  // 發文電腦：換了一台以設定時間較新的為準；同一台合併名字（較新的）與測試連線的 ping／pong（取較大）
  const lh = pubHost(), rh = rp.host;
  if (rh?.id) {
    let nh = null;
    if (!lh || rh.id !== lh.id) { if (!lh || (rh.at || 0) > (lh.at || 0)) nh = rh; }
    else {
      const m = { id: lh.id, at: Math.max(lh.at || 0, rh.at || 0), name: (rh.nameAt || 0) > (lh.nameAt || 0) ? rh.name : lh.name, nameAt: Math.max(lh.nameAt || 0, rh.nameAt || 0), ping: Math.max(lh.ping || 0, rh.ping || 0), pong: Math.max(lh.pong || 0, rh.pong || 0) };
      if (JSON.stringify(m) !== JSON.stringify({ id: lh.id, at: lh.at || 0, name: lh.name, nameAt: lh.nameAt || 0, ping: lh.ping || 0, pong: lh.pong || 0 })) nh = m;
    }
    if (nh) { store.set('pubHost', nh); ch = true; }
  }
  store.set('pubList', [...map.values()]); store.set('pubTomb', tomb);
  if (ch) setTimeout(pubAfterMerge, 0);
  return ch;
}
// 收到別台的清單後：發文電腦把新的排程交給擴充功能；有人按「測試連線」就回應
function pubAfterMerge() {
  if (pubExt() && !thMobile()) pubSync(true);
  const h = pubHost();
  if (pubIsHost() && (h.ping || 0) > (h.pong || 0)) { store.set('pubHost', { ...h, pong: h.ping }); markDirty(); syncNow(); }
  pubListRedraw();
}
function pubClaim(name) {
  const h = pubHost(), mine = h?.id === pubDev(), now = Date.now();
  store.set('pubHost', { id: pubDev(), name: name || (mine && h.name) || '發文電腦', nameAt: now, at: mine ? h.at : now, ping: mine ? h.ping || 0 : 0, pong: mine ? h.pong || 0 : 0 });
  markDirty(); syncNow().then(() => pubSync(true)); pubListRedraw();
}
let pubPingMsg = '';
function pubHostHtml() {
  const h = pubHost(), mine = pubIsHost();
  const who = !h ? '<b>還沒有發文電腦</b>：請在要負責發文的電腦（裝好擴充功能）打開設定頁按「設為發文電腦」。'
    : `發文電腦：<b>${esc(h.name)}</b>${mine ? '（就是這台）' : ''}${pubPingMsg && !mine ? `　${pubPingMsg}` : ''}`;
  const btns = (h && !mine ? '<button type="button" class="ghost" data-act="pubPing">測試連線</button>' : '')
    + (pubExt() && !thMobile() ? `<button type="button" class="ghost" data-act="pubClaim">${mine ? '改名字' : '設為發文電腦'}</button>` : '');
  return `<div class="pub-host"><span>🖥️ ${who}</span>${btns ? `<span class="pub-host-b">${btns}</span>` : ''}</div>`;
}
// 設定頁的「發文電腦」卡片：綁定這台電腦、測試連線
function pubHostDraw() {
  const el = $('#setHost'); if (!el) return;
  el.innerHTML = `<h2>發文電腦（手機交給電腦自動發 Threads）</h2>${pubHostHtml()}
    <p class="hint">發布清單的排程、手機上的「交給發文電腦發布」，都由這台電腦的擴充功能發到 Threads（這台的 Chrome 與 Tomatopick 網頁要開著）。只能指定一台，避免重複發文。${pubExt() && !thMobile() ? '' : '<br>要設定發文電腦，請在裝好擴充功能的電腦上打開這一頁。'}</p>`;
}
const pubListRedraw = () => { pubDraw(); pubHostDraw(); };
{ const rs = RENDER.settings; RENDER.settings = () => { rs(); pubHostDraw(); }; }
// 發文電腦：每分鐘輕量檢查雲端（只讀版本時間），有新資料才同步下來（不會定時回報在線，要知道就按「測試連線」）
setInterval(async () => {
  if (!pubIsHost() || location.protocol === 'file:') return;
  // 發文結果：網頁在背景時不會觸發 focus，每分鐘向擴充功能拿一次（只在本機，不用網路）；有變化 pubSave 會自動同步回雲端
  await pubPull().catch(() => {});
  if (syncing) return;
  try {
    const hd = {}; if (S.accessCode) hd['x-access-code'] = S.accessCode;
    const j = await (await fetch('/api/data?check=1', { headers: hd, cache: 'no-store' })).json();
    if (j?.ok && j.at > (syncAt || 0)) await syncNow();
  } catch { /* 網路不穩，下次再試 */ }
}, 60e3);
const pubExt = () => document.documentElement.dataset.tpThreadsExt === '1';
const pubPad = (n) => String(n).padStart(2, '0');
const pubLocal = (d) => `${d.getFullYear()}-${pubPad(d.getMonth() + 1)}-${pubPad(d.getDate())}T${pubPad(d.getHours())}:${pubPad(d.getMinutes())}`;
const pubWhen = (s) => { const t = new Date(s).getTime(); return Number.isFinite(t) ? t : 0; };

// 跟擴充功能講話（透過 site.js 轉給背景程式），等它回覆
function pubAsk(type, data = {}, ms = 8000) {
  return new Promise((ok) => {
    if (!pubExt()) { ok(null); return; }
    const rid = uid();
    const on = (e) => { if (e.source !== window || e.data?.source !== 'tp-ext' || e.data.rid !== rid) return; window.removeEventListener('message', on); clearTimeout(tm); ok(e.data); };
    const tm = setTimeout(() => { window.removeEventListener('message', on); ok(null); }, ms);
    window.addEventListener('message', on);
    window.postMessage({ source: 'tomatopick', type, rid, ...data }, location.origin);
  });
}

/* ---------- 加入清單（商品卡、活動、蝦皮商品上的「＋發布清單」） ---------- */
async function pubMake(b) {
  const k = b.dataset.k, id = b.dataset.id;
  if (k === 'p') {
    const p = cpFind(b.dataset.p, id); if (!p) throw new Error('找不到這個商品，請重新整理列表');
    const url = await cpLink('p', id, b); cpPromo(p);
    return { src: 'cp-p', ref: id, name: p.name, url, note: `酷澎商品：${p.name}${p.rocket ? '\n火箭配送' : ''}${p.free ? (p.rocket ? '，免運' : '\n免運') : ''}` };
  }
  if (k === 'e') {
    const ev = cpEvFind(id); const url = await cpLink('e', id, b); cpPromoEv(ev);
    const name = ev?.name || `活動 ${id}`;
    return { src: 'cp-e', ref: id, name, url, note: `酷澎活動：${name}${ev?.start || ev?.end ? `\n活動期間：${ev.start || ''}～${ev.end || ''}` : ''}${ev?.count ? `\n活動商品 ${fmt(ev.count)} 件` : ''}` };
  }
  const i = items.find((x) => x.id === id); if (!i?.aff) throw new Error('這個商品還沒有分潤連結');
  // 銷售量：匯入時取區間下限（「3,000+」記成 3000），所以寫「以上」
  return { src: 'shop', ref: id, name: i.name, url: i.aff, note: `蝦皮商品：${i.name}${num(i.sales) > 0 ? `\n銷售量：已售出 ${fmt(num(i.sales))} 件以上` : ''}` };
}

/* ---------- 產生串文（和串文發布一樣的模板；沒有圖片） ---------- */
async function pubGen(r, btn) {
  const tpl = r.tpl || '';
  const norm = (v) => {
    if (!v || typeof v !== 'object') return null;
    const t = (x) => (typeof x === 'string' ? x : typeof x?.text === 'string' ? x.text : '');
    const p1 = t(v.post1) || t(v.first), p2 = t(v.post2) || t(v.second);
    return p1.trim() && (p2.trim() || thInline(tpl || v.template)) ? { ...v, p1, p2 } : null;
  };
  // 有附圖：跟串文發布一樣以圖片為主（數字、價格、期限照圖片），同時請 AI 規劃圈重點與標籤文字；沒附圖才不寫價格
  const ids = (r.imgs || []).map((x) => x.id);
  const datas = await Promise.all(ids.map(pubImgGet));
  if (datas.some((d) => !d)) throw new Error('有圖片讀不到（可能還沒同步到雲端），請重新選圖片或稍後再試');
  const imgs = await Promise.all(datas.map((d) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok({ name: '', ai: thCanvas(im, 1024), br: thCanvas(im, 1200), post: thCanvas(im, 2048) }); im.onerror = () => no(new Error('圖片讀不出來，請換一張')); im.src = d; })));
  const aiOf = (cv) => ({ mime: 'image/jpeg', data: cv.toDataURL('image/jpeg', 0.8).split(',')[1] });
  const mark = (im) => ai('thread_marks', { images: [im] }).then((j) => { const v = j.json || looseJSON(j.text); if (!v) throw new Error('bad'); return v; });
  const images = imgs.map((m) => aiOf(m.ai));
  const marksP = Promise.all(images.map((im) => mark(im).catch(() => mark(im)).catch(() => ({ failed: true }))));   // 和寫串文同時進行
  const note = ids.length ? pubNoPrice(r.note) : `${pubNoPrice(r.note)}
（不要寫任何價格或金額）`;
  const once = async () => { const j = await ai('thread_post', { note, mall: mallOf(r.url), images, tpl }, btn); return norm(j.json || looseJSON(j.text)); };
  let o = null;
  try { o = await once(); } catch (e) { if (e.status !== 504) throw e; }
  if (!o) o = await once();   // 格式不完整或逾時：再試一次
  const marks = await marksP;
  if (!o) throw new Error('AI 回傳的格式不完整，請稍後再試');
  const tp = TH_CODES.includes(tpl) ? tpl : (TH_CODES.includes(o.template) ? o.template : 'A');
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const post2raw = thInline(tp) ? thReplyFor(tp, s(o.kw, 20).replace(/[「」"]/g, '')) : thClean(s(o.p2, 800));
  r.tplUsed = tp;
  r.post1 = thDot(thNoAff(thMeta(thClean(s(o.p1, 1500)), !ids.length)));
  // 發布用圖片：照串文發布的做法畫上圈選、標籤文字、領券步驟（AI 選用的、依它排的順序）
  pubImgDrop((r.imgOut || []).map((x) => x.id)); r.imgOut = [];
  if (ids.length) {
    o._marks = marks;
    const keep = th.imgs; let outs = [];
    try {
      th.imgs = imgs;
      const pics = thPicsFrom(o, imgs.length);
      if (!pics.some((p) => p.use)) pics.forEach((p) => { p.use = true; });
      thPrep(pics);
      outs = pics.filter((p) => p.use).sort((a, c) => a.order - c.order).map((p) => { const cv = document.createElement('canvas'); thRender(cv, p.k, p); return cv.toDataURL('image/jpeg', 0.9); });
    } finally { th.imgs = keep; }
    for (const data of outs) { const iid = 'img_' + uid(); await pubIdbDo('readwrite', (st) => st.put(data, iid)); r.imgOut.push({ id: iid, up: await pubImgUp(iid, data) }); }
  }
  r.imgUse = [];
  r.facts = (Array.isArray(o.facts) ? o.facts : []).map((x) => s(x, 200)).filter(Boolean).slice(0, 12);
  r.post2 = thDot(thPost2({ aff: r.url, thread: { post2: post2raw } }));
  r.warn = (Array.isArray(o.warnings) ? o.warnings : []).map((x) => s(x, 200)).filter(Boolean).slice(0, 6);
}


/* ---------- 圖片（選填）：和串文發布一樣，AI 會看圖寫串文，選用的圖依序放在第二則 ----------
 * 本機存在 IndexedDB；同時上傳到雲端（/api/img），手機選的圖發文電腦才拿得到。清單只記圖片編號。 */
const PUB_IMG_MAX = 4;
const pubIdb = () => new Promise((ok, no) => { const q = indexedDB.open('tp-pub', 1); q.onupgradeneeded = () => q.result.createObjectStore('img'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
async function pubIdbDo(mode, fn) { const db = await pubIdb(); return new Promise((ok, no) => { const t = db.transaction('img', mode), q = fn(t.objectStore('img')); t.oncomplete = () => ok(q?.result); t.onerror = () => no(t.error); }); }
const pubImgHd = () => { const h = {}; if (S.accessCode) h['x-access-code'] = S.accessCode; return h; };
async function pubImgUp(id, data) {
  try { const r = await fetch(`/api/img?id=${id}`, { method: 'PUT', headers: pubImgHd(), body: data }); return r.ok; } catch { return false; }
}
async function pubImgGet(id) {
  const loc = await pubIdbDo('readonly', (s) => s.get(id)).catch(() => null); if (loc) return loc;
  try {
    const j = await (await fetch(`/api/img?id=${id}`, { headers: pubImgHd(), cache: 'no-store' })).json();
    if (j?.ok && j.data) { pubIdbDo('readwrite', (s) => s.put(j.data, id)).catch(() => {}); return j.data; }
  } catch { /* 拿不到 */ }
  return null;
}
function pubImgDrop(ids) {
  for (const id of ids || []) { pubIdbDo('readwrite', (s) => s.delete(id)).catch(() => {}); fetch(`/api/img?id=${id}`, { method: 'DELETE', headers: pubImgHd() }).catch(() => {}); }
}
// 讀檔 → 縮到最長邊 1600px 的 JPEG
const pubImgRead = (f) => new Promise((ok, no) => {
  const url = URL.createObjectURL(f), im = new Image();
  im.onload = () => { const k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.85)); };
  im.onerror = () => { URL.revokeObjectURL(url); no(new Error(`「${f.name}」讀不出來，請換一張（建議 JPG／PNG）`)); };
  im.src = url;
});
// 給 AI 看的縮小版（1024px）
const pubImgAi = (data) => new Promise((ok) => {
  const im = new Image();
  im.onload = () => { const k = Math.min(1, 1024 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); ok({ mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.8).split(',')[1] }); };
  im.onerror = () => ok(null); im.src = data;
});
// 要放進第二則的圖片：AI 選用的（依它排的順序）；之後才加的圖還沒重新產生就全部放
// 發布用圖片：產生串文時畫好的（已圈重點、加標籤），依 AI 排的順序
const pubImgUse = (r) => (r.imgOut || []).map((x) => x.id);
// 有選圖片但還沒有對應的發布用圖片（之後才加圖、改過圖）→ 要重新產生
const pubImgNeed = (r) => !!r.imgs?.length && (!r.imgOut?.length || !!r.stale);
// 還沒傳到雲端的圖補傳（排入排程交給發文電腦前）
async function pubImgEnsure(L) {
  let bad = 0;
  for (const r of L) for (const x of [...(r.imgs || []), ...(r.imgOut || [])]) if (!x.up) { const d = await pubImgGet(x.id); if (d && await pubImgUp(x.id, d)) x.up = true; else bad++; }
  return bad;
}

/* ---------- 發文前檢查：有問題就不發，標成失敗並寫原因 ---------- */
// 有附圖、或是在串文發布／趨勢貼文寫好交過來的：內容以圖片、文章為準，不用補充說明比對數字、活動、價格
const pubFree = (r) => !!(r.imgs?.length || r.imgOut?.length || r.manual);
function pubCheck(r) {
  const p1 = String(r.post1 || ''), p2 = String(r.post2 || ''), both = `${p1}
${p2}`, bad = [];
  const len = (t) => [...t.replace(/\s/g, '')].length;
  if (len(p1) < 15) bad.push('第一則太短');
  if ([...p1].length > 500) bad.push(`第一則超過 Threads 上限 500 字（${[...p1].length} 字）`);
  if ([...p2].length > 500) bad.push(`第二則超過 Threads 上限 500 字（${[...p2].length} 字）`);
  if (/【[^】]*】|\{\{[^}]*\}\}/.test(both)) bad.push('有沒換掉的【】或 {{ }} 佔位文字');
  // 有附圖時，模板 C 第二則本來就用「圖一）」介紹每張圖，不算說明用字
  const meta = both.match(pubFree(r) ? /補充說明|截圖|沒有提到|未提供|沒有附圖/ : /補充說明|截圖|圖片|圖一|圖二|沒有提到|未提供|沒有附圖/);
  if (meta) bad.push(`出現說明用的字「${meta[0]}」`);
  if (!r.url || !p2.includes(r.url)) bad.push('第二則沒有分潤連結');
  if (/https?:\/\//.test(p1)) bad.push('第一則有網址（連結只能放第二則）');
  const price = both.match(/NT\$\s?\d|\$\s?\d[\d,]*|\d[\d,]*\s*(元|塊)(?![旦宵素])|售價|定價|原價|特價\s*\d|價格[：:]/);
  if (price && !pubFree(r)) bad.push(`寫了價格「${price[0]}」`);   // 有附圖時以圖片為主，可以寫圖上的價格

  // ① 資訊是否符合：數字要在補充說明／商品名稱裡找得到（10 以下的小數字當作「3 件事」這類寫法，不檢查）
  const nums = (t) => (String(t).replace(/https?:\/\/\S+/g, '').replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(\.\d+)?/g) || []).map((x) => String(Number(x)));
  const known = new Set([...nums(r.note || ''), ...nums(r.name || ''), ...nums((r.facts || []).join(' '))]);
  const odd = [...new Set(nums(p1).concat(nums(p2)))].filter((x) => Number(x) > 10 && !known.has(x));
  // 有附圖時數字以圖片為準（AI 從圖片讀的），沒辦法用補充說明比對，就不檢查
  if (odd.length && !pubFree(r)) bad.push(`有補充說明裡沒有的數字「${odd.slice(0, 3).join('、')}」（可能是 AI 編的）`);
  const promo = both.match(/活動期間|限時|倒數|折價券|優惠券|折扣碼|滿額|買一送一|下殺|\d+\s*折/);
  // 有附圖時以圖片為主：活動、優惠、限時折扣照圖片寫，不用補充說明比對
  if (promo && !pubFree(r) && !/活動|優惠|折|券|限時/.test(r.note || '')) bad.push(`提到補充說明沒有的活動或優惠「${promo[0]}」`);

  // ② 格式是否正確
  if (p1.split('\n').filter((x) => x.trim()).length < 3) bad.push('第一則少於 3 行，格式不對');
  if (/\*\*|^#{1,6}\s|```|^\s*[-*]\s/m.test(both)) bad.push('有 Markdown 符號（** # ``` -）');
  if (/["{}]\s*(post1|post2|template|warnings)\b|\b(post1|post2)\s*["：:]/i.test(both)) bad.push('混進 AI 的程式格式文字（post1／post2…）');
  if (/\n\s*\n\s*\n/.test(both)) bad.push('有連續多個空行');
  const en = both.replace(/https?:\/\/\S+/g, '').match(/[A-Za-z]+(\s+[A-Za-z]+){4,}/);
  if (en) bad.push(`有一整段英文「${en[0].slice(0, 30)}」`);

  // ③ 怪字：亂碼、簡體字、日韓等其他文字、控制字元、同一個字連打太多次
  if (/�|â€|Ã[\x80-\xBF]|ï¼|ã€/.test(both)) bad.push('有亂碼');
  if (/[\p{Co}]|[\x00-\x08\x0B-\x1F\x7F]/u.test(both)) bad.push('有看不見的控制字元');
  const alien = both.match(/[^\p{Script=Han}\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}\p{Script=Bopomofo}]/u);
  if (alien) bad.push(`有怪字「${alien[0]}」（日文、韓文或其他語言的字）`);
  const simp = both.match(/[们这个说为发买卖价东边时会来对么没还进关开现实点优质产图样让给觉试员单数号]/);
  if (simp) bad.push(`有簡體字「${simp[0]}」`);
  // 語助詞連打（啊啊啊啊、哈哈哈哈）是模板 G 這類的語氣，不算怪字
  const rep = [...both.matchAll(/([\p{Script=Han}A-Za-z])\1{3,}/gu)].find((m) => !/[啊阿哈呵嗚喔哇欸耶唷呀嘿吼噢哦]/.test(m[1]));
  if (rep) bad.push(`同一個字連打太多次「${rep[0]}」`);
  return bad;
}

/* ---------- 送到 Threads（擴充功能自動填好兩則並按發佈） ---------- */
async function pubSend(r) {
  if (pubImgNeed(r)) throw new Error('圖片改過了，還沒重新產生串文，這篇沒有發布');
  const use = pubImgUse(r), images = (await Promise.all(use.map(pubImgGet))).filter(Boolean);
  if (images.length < use.length) throw new Error('有圖片讀不到（可能還沒同步到雲端），這篇沒有發布');
  const res = await pubAsk('threads-post', { post1: r.post1, post2: r.post2, images, imgAt: r.imgAt || 2, autoPost: true, pubId: r.id }, 20000);
  if (!res?.ok) throw new Error(res?.error || '擴充功能沒有回應');
}
async function pubRun(id, btn) {
  const L = pubList(), r = L.find((x) => x.id === id); if (!r) return;
  try {
    let fresh = false;
    if (!r.post1 || pubImgNeed(r)) { r.status = 'gen'; pubSave(L); pubDraw(); await pubGen(r, btn); r.stale = false; fresh = true; }
    let bad = pubCheck(r);
    // 這次才產生的（不是你改過的）檢查沒過：自動重新產生一次
    if (bad.length && fresh) { await pubGen(r, btn); bad = pubCheck(r); }
    if (bad.length) { r.stale = false; throw new Error(`發文前檢查沒過，沒有發布：${bad.join('；')}。請按「看／改串文」修改或重新產生後再排。`); }
    r.status = 'sent'; r.sentAt = new Date().toISOString(); r.err = ''; pubSave(L); pubDraw();
    await pubSend(r);
  } catch (e) { r.status = 'fail'; r.err = e.message || String(e); pubAsk('pub-fail', { pubId: r.id, msg: r.err }, 3000); }
  pubSave(L); pubDraw();
}

// 把「已排程」的時間交給擴充功能（每次整份重送，刪除或改時間會一起更新）
async function pubSync(quiet) {
  const L = pubList();
  const items = pubIsHost() ? L.filter((r) => r.status === 'sched' && pubWhen(r.at)).map((r) => ({ id: r.id, at: pubWhen(r.at) })) : [];
  const res = await pubAsk('pub-schedule', { items, origin: location.origin });
  if (!res && !quiet) toast('擴充功能沒有回應：請到 chrome://extensions 重新載入，再重新整理這頁');
  return !!res;
}
// 從擴充功能取回發布結果（成功／失敗）
async function pubPull() {
  const res = await pubAsk('pub-results', {}, 4000); if (!res?.results) return;
  const L = pubList(); let ch = false;
  for (const r of L) {
    const x = res.results[r.id]; if (!x || r.doneAt === x.at) continue;
    r.status = x.ok ? 'posted' : 'fail'; r.err = x.ok ? '' : (x.msg || '發布失敗'); r.doneAt = x.at; ch = true;
  }
  if (ch) { pubSave(L); pubDraw(); }
}

/* ---------- 頁面：表格／卡片（和點擊統計一樣可以切換），已發布的標上「✅ 已發布」 ---------- */
const PUB_SRC = { 'cp-p': '酷澎商品', 'cp-e': '酷澎活動', shop: '蝦皮商品', th: '串文發布', tr: '趨勢貼文' };
const pubLock = (r) => ['gen', 'sent', 'posted'].includes(r.status);
const pubT = (iso) => (iso ? String(iso).replace('T', ' ').slice(0, 16) : '');
const pubPostedAt = (r) => { if (!r.doneAt) return pubT(r.sentAt); const d = new Date(r.doneAt); return Number.isFinite(d.getTime()) ? pubT(pubLocal(d)) : ''; };
function pubBadge(r) {
  if (r.status === 'posted') return '<span class="pub-st">✅ 已發布</span>';
  return `<span class="pub-st">${PUB_ST[r.status] || ''}</span>`;
}
function pubActs(r) {
  const id = esc(r.id), lock = pubLock(r);
  if (r.status === 'posted') return `<button type="button" data-act="pubEdit" data-id="${id}">看串文</button><button type="button" class="ghost" data-act="pubDel" data-id="${id}">移除</button>`;
  return `<button type="button" data-act="pubEdit" data-id="${id}"${lock ? ' disabled' : ''}>${r.post1 ? '看／改串文' : '補充說明／產生'}</button>`
    + (pubIsHost() ? `<button type="button" data-act="pubNow" data-id="${id}"${lock ? ' disabled' : ''}>立即發布</button>` : '')
    + `<button type="button" class="ghost" data-act="pubDel" data-id="${id}"${lock && r.status !== 'posted' ? ' disabled' : ''}>移除</button>`;
}
const pubTime = (r) => `<input type="datetime-local" data-pid="${esc(r.id)}" data-f="at" value="${esc(r.at || '')}"${pubLock(r) ? ' disabled' : ''} aria-label="發布時間">`;
const pubTpl = (r) => r.manual ? `<span class="muted sm">${esc(r.tplUsed ? thTplName(r.tplUsed) : '已寫好')}</span>` : `<select data-pid="${esc(r.id)}" data-f="tpl"${pubLock(r) ? ' disabled' : ''} aria-label="串文模板">${Object.entries(TH_TPL).map(([v, t]) => `<option value="${v}"${(r.tpl || '') === v ? ' selected' : ''}>${esc(t[0])}</option>`).join('')}</select>`;
const pubGenTxt = (r) => (r.manual && r.status !== 'posted' && !pubCheck(r).length ? '已寫好' : !r.post1 ? '時間到才產生' : r.status !== 'posted' && pubCheck(r).length ? '<span class="err">⚠️ 檢查沒過，時間到不會發</span>' : `已產生${r.stale ? '（改過設定，建議重新產生）' : ''}`);
function pubTable(L) {
  return `<div class="tw"><table class="pub-tbl"><thead><tr><th>#</th><th>商品／活動</th><th>發布時間</th><th>串文模板</th><th>串文</th><th>狀態</th><th>操作</th></tr></thead><tbody>
    ${L.map((r, k) => `<tr class="pub-tr st-${r.status}"><td class="pt-n">${k + 1}</td>
      <td class="pt-name"><b>${esc(r.name)}</b>${r.imgs?.length ? ` <span class="tag">🖼️${r.imgs.length}</span>` : ''}<br><span class="muted sm">${PUB_SRC[r.src] || ''}</span>${r.err && r.status !== 'posted' ? `<br><span class="err sm">${esc(r.err)}</span>` : ''}</td>
      <td class="pt-at">${pubTime(r)}</td><td class="pt-tpl">${pubTpl(r)}</td><td class="sm pt-gen">${pubGenTxt(r)}</td><td class="pt-st">${pubBadge(r)}${r.status === 'posted' && pubPostedAt(r) ? `<br><span class="muted sm">${esc(pubPostedAt(r))}</span>` : ''}</td><td class="cp-tacts pt-act">${pubActs(r)}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function pubCards(L) {
  return `<div class="cards">${L.map((r, k) => `<div class="pc pub-card st-${r.status}">
    <div class="pub-top"><span class="pub-n">${k + 1}</span><div class="pub-name"><b>${esc(r.name)}${r.imgs?.length ? ` <span class="tag">🖼️${r.imgs.length}</span>` : ''}</b><span class="muted sm">${PUB_SRC[r.src] || ''}</span></div>${pubBadge(r)}</div>
    <div class="pub-set"><label>發布時間${pubTime(r)}</label><label>串文模板${pubTpl(r)}</label></div>
    <p class="muted sm">${r.status === 'posted' ? `發布於 ${esc(pubPostedAt(r) || '')}` : `串文：${pubGenTxt(r)}`}</p>
    ${r.post1 ? `<p class="pub-peek">${esc(r.post1.split('\n').slice(0, 3).join(' '))}</p>` : ''}
    ${r.err && r.status !== 'posted' ? `<p class="err sm">${esc(r.err)}</p>` : ''}
    <div class="acts">${pubActs(r)}</div></div>`).join('')}</div>`;
}
let pubDrawLater = false;
// 離開欄位後補畫；如果是直接去按清單裡的按鈕（例如選完時間馬上按「排入排程」），等放開手指、按鈕動作做完再畫，避免按鈕被換掉按不到
let pubPress = false;
// 保險：等待重畫時每秒看一次是不是已經離開欄位（有些瀏覽器離開時不會觸發 focusout）
setInterval(() => { if (!pubDrawLater || pubPress) return; const ae = document.activeElement, el = $('#pubBody'); if (!(ae && el?.contains(ae) && ae.matches('input,select,textarea'))) pubDraw(); }, 1000);
document.addEventListener('pointerdown', (e) => { if ($('#pubBody')?.contains(e.target)) pubPress = true; }, true);
const pubRelease = () => { if (!pubPress) return; pubPress = false; if (pubDrawLater) setTimeout(() => { if (pubDrawLater) pubDraw(); }, 120); };
document.addEventListener('pointerup', pubRelease, true); document.addEventListener('pointercancel', pubRelease, true);
document.addEventListener('focusout', (e) => { if (pubDrawLater && $('#pubBody')?.contains(e.target)) setTimeout(() => { if (pubDrawLater && !pubPress) pubDraw(); }, 150); });
function pubDraw() {
  const el = $('#pubBody'); if (!el || $('#v-publist')?.hidden) return;
  // 正在操作清單裡的欄位（手機選日期時會先觸發 change）：先不重畫，免得選單被關掉；離開欄位後再畫
  const ae = document.activeElement; if (ae && el.contains(ae) && ae.matches('input,select,textarea')) { pubDrawLater = true; return; }
  pubDrawLater = false;
  const all = pubList(), keep = { from: $('#pubFrom')?.value, gap: $('#pubGap')?.value }, view = store.get('pubView', 'table');
  const now = new Date(Date.now() + 10 * 60e3); now.setMinutes(Math.ceil(now.getMinutes() / 10) * 10, 0, 0);
  // 未發布的照時間排前面（沒設時間的最後），已發布的放最下面
  const tk = (r) => (r.status === 'posted' ? 2 : r.at ? 0 : 1);
  const L = all.slice().sort((a, c) => tk(a) - tk(c) || (tk(a) === 2 ? String(c.doneAt || c.sentAt || '').localeCompare(String(a.doneAt || a.sentAt || '')) : String(a.at || '').localeCompare(String(c.at || ''))));
  const todo = L.filter((r) => r.status !== 'posted'), nDone = L.length - todo.length;
  const nReady = todo.filter((r) => r.at && !['gen', 'sent'].includes(r.status)).length;
  el.innerHTML = `
    <div class="card pub-head">
      <div class="th-pub-head"><b>排程發布</b>${thMobile() ? '<span class="th-badge">手機：設定好交給發文電腦</span>' : pubExt() ? `<span class="th-badge ok">擴充功能已安裝${extVer() ? ` v${esc(extVer())}` : ''}</span>` : '<span class="th-badge">尚未安裝擴充功能</span>'}</div>
      <p class="hint">時間到時，發文電腦的擴充功能會自動產生串文、開啟 Threads、填好兩則並按「發佈」。<b>手機也能加入、設定、按「排入排程」</b>，會自動同步，發文電腦一分鐘內接手；發文電腦的 Chrome 與這個網頁要開著。</p>
      <p class="hint pub-hostline">🖥️ ${pubHost() ? `發文電腦：<b>${esc(pubHost().name)}</b>${pubIsHost() ? '（就是這台）' : ''}` : '<b class="err">還沒有發文電腦</b>'}｜<a href="#settings">到設定頁綁定電腦、測試連線</a></p>
      ${thMobile() ? '' : pubExt() ? extUpdHtml() : `<details class="th-extneed" open><summary>先安裝擴充功能（只要一次）</summary>${extSteps()}</details>`}
      ${todo.length ? `<div class="pub-fill"><label>從<input type="datetime-local" id="pubFrom" value="${esc(keep.from || pubLocal(now))}"></label>
        <label>每隔<select id="pubGap">${[[30, '30 分鐘'], [60, '1 小時'], [120, '2 小時'], [180, '3 小時'], [360, '6 小時'], [1440, '1 天']].map(([v, t]) => `<option value="${v}"${String(keep.gap || 120) === String(v) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <button type="button" class="pri" data-act="pubFill">幫還沒設時間的排上時間</button></div>
        <div class="acts"><button type="button" class="pri" data-act="pubSchedule">排入排程（${nReady} 篇）</button>
        <button type="button" data-act="pubGenAll">先產生全部串文</button></div>` : ''}
    </div>
    ${L.length ? `<div class="cp-h2"><h2>清單（未發布 ${todo.length}${nDone ? `｜已發布 ${nDone}` : ''}）</h2><div class="tabs cp-view" role="tablist" aria-label="顯示方式">${[['table', '表格'], ['card', '卡片']].map(([k, l]) => `<button type="button" role="tab" data-act="pubView" data-v="${k}" aria-selected="${view === k}">${l}</button>`).join('')}</div></div>
      ${view === 'card' ? pubCards(L) : pubTable(L)}
      ${nDone ? `<div class="acts"><button type="button" class="ghost" data-act="pubClearDone">清除已發布（${nDone}）</button></div>` : ''}`
    : '<p class="empty">清單是空的。到「酷澎熱銷／搜尋／特價／活動」或「蝦皮商品」按「＋發布清單」把商品、活動加進來。</p>'}`;
}
function renderPublist() { pubDraw(); pubPull(); }

// 看／改串文的視窗（表格、卡片共用）
function pubDlg(id) {
  const r = pubList().find((x) => x.id === id), d = $('#dlg'); if (!r) return;
  const ro = pubLock(r) ? ' disabled' : '';
  d.innerHTML = `<div class="dlg-head"><h2>${esc(r.name)}</h2><button type="button" data-act="closeDlg" aria-label="關閉">✕</button></div>
    <p class="hint">${PUB_SRC[r.src] || ''}｜${pubBadge(r)}${r.at ? `｜預定 ${esc(pubT(r.at))}` : ''}</p>
    <div class="pub-dlg" data-pid="${esc(r.id)}">
      ${r.manual ? `<p class="muted sm">這則是在「${PUB_SRC[r.src] || '其他頁面'}」寫好交過來的，發布時照下面的內容${r.imgOut?.length ? `，${r.imgOut.length} 張圖片放在第${r.imgAt === 1 ? '一' : '二'}則` : ''}。</p>
        ${r.imgOut?.length ? `<div class="pub-thumbs out">${r.imgOut.map((x, k) => `<figure><a data-imgfull="${esc(x.id)}" title="看大圖"><img data-img="${esc(x.id)}" alt="圖片 ${k + 1}"></a><figcaption>第 ${k + 1} 張${x.up ? '' : '｜⚠️ 未上傳'}</figcaption></figure>`).join('')}</div>` : ''}` : `
      <label>串文模板${pubTpl(r)}</label>
      <label>補充說明（AI 依這段寫；沒寫的數字不會亂編）<textarea data-pid="${esc(r.id)}" data-f="note" rows="4"${ro}>${esc(r.note || '')}</textarea></label>
      <div class="pub-imgs"><b>圖片（選填，最多 ${PUB_IMG_MAX} 張）</b>
        <p class="hint">跟串文發布一樣：AI 會看圖片寫串文、圈重點、加標籤文字，選用的圖片依序放在第二則。有圖片時以圖片為主（數字、價格、期限照圖片）；沒有圖片就只照補充說明寫，也不寫價格。</p>
        <div class="pub-thumbs">${(r.imgs || []).map((x, k) => `<figure><img data-img="${esc(x.id)}" alt="原圖 ${k + 1}"><figcaption>原圖 ${k + 1}${x.up ? '' : '｜⚠️ 未上傳'}</figcaption>${ro ? '' : `<button type="button" class="ghost" data-act="pubImgDel" data-id="${esc(r.id)}" data-img="${esc(x.id)}" aria-label="移除原圖 ${k + 1}">✕</button>`}</figure>`).join('')}</div>
        ${r.imgOut?.length && !pubImgNeed(r) ? `<b class="sm">發布用圖片（已圈重點、加標籤，依序放在第二則）</b><div class="pub-thumbs out">${r.imgOut.map((x, k) => `<figure><a data-imgfull="${esc(x.id)}" title="看大圖"><img data-img="${esc(x.id)}" alt="發布用圖片 ${k + 1}"></a><figcaption>第二則第 ${k + 1} 張${x.up ? '' : '｜⚠️ 未上傳'}</figcaption></figure>`).join('')}</div>` : ''}
        ${ro || (r.imgs || []).length >= PUB_IMG_MAX ? '' : `<label class="btn pub-imgpick">🖼️ 選擇圖片<input type="file" accept="image/*" multiple hidden data-pubimg="${esc(r.id)}"></label>`}
        ${r.post1 && pubImgNeed(r) ? '<p class="err sm">圖片改過了，請按「重新產生」：AI 會重新看圖、圈重點（排程時間到也會自動重新產生）。</p>' : ''}
      </div>`}
      ${r.post1 ? `${r.manual ? '' : `<p class="muted sm">已產生（模板 ${esc(thTplName(r.tplUsed || 'A'))}）。發布時用下面這份，可以直接修改。</p>`}
        <label>第一則<textarea data-pid="${esc(r.id)}" data-f="post1" rows="8"${ro}>${esc(r.post1)}</textarea></label>
        <label>第二則<textarea data-pid="${esc(r.id)}" data-f="post2" rows="3"${ro}>${esc(r.post2)}</textarea></label>
        ${r.status !== 'posted' && pubCheck(r).length ? `<div class="th-warn pub-bad"><b>❌ 發文前檢查沒過（時間到不會發）</b><ul>${pubCheck(r).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : r.status !== 'posted' ? '<p class="ok sm">✅ 發文前檢查通過</p>' : ''}
        ${r.warn?.length ? `<div class="th-warn"><b>⚠️ 發文前請確認</b><ul>${r.warn.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}` : '<p class="muted sm">還沒產生串文：時間到會自動產生；想先看內容可以按「先產生串文」。</p>'}
      ${r.err && r.status !== 'posted' ? `<p class="err">${esc(r.err)}</p>` : ''}
    </div>
    <div class="btns">${ro || r.manual ? '' : `<button type="button" class="pri" data-act="pubGenOne" data-id="${esc(r.id)}">${r.post1 ? '重新產生' : '先產生串文'}</button>`}<button type="button" class="ghost" data-act="closeDlg">關閉</button></div>`;
  if (!d.open) d.showModal();
  $$('img[data-img]', d).forEach(async (im) => { const u = await pubImgGet(im.dataset.img); if (u) im.src = u; else im.alt = '讀不到這張圖片'; });
}
document.addEventListener('click', async (e) => {
  const a = e.target.closest?.('[data-imgfull]'); if (!a) return;
  const u = await pubImgGet(a.dataset.imgfull); if (!u) return;
  const w = window.open(); if (w) { w.document.title = '發布用圖片'; const im = w.document.createElement('img'); im.src = u; im.style.maxWidth = '100%'; w.document.body.append(im); }
});
// 選擇圖片：縮圖後存本機並上傳雲端
document.addEventListener('change', async (e) => {
  const id = e.target.dataset?.pubimg; if (!id) return;
  const files = [...(e.target.files || [])].filter((f) => /^image\//.test(f.type)); if (!files.length) return;
  const L0 = pubList(), r0 = L0.find((x) => x.id === id); if (!r0) return;
  const room = PUB_IMG_MAX - (r0.imgs || []).length; if (files.length > room) toast(`最多 ${PUB_IMG_MAX} 張，只加入前 ${room} 張`);
  toast('圖片處理中…');
  const add = [];
  for (const f of files.slice(0, room)) {
    try { const data = await pubImgRead(f), iid = 'img_' + uid(); await pubIdbDo('readwrite', (st) => st.put(data, iid)); add.push({ id: iid, up: await pubImgUp(iid, data) }); }
    catch (er) { toast(er.message || String(er)); }
  }
  const L = pubList(), r = L.find((x) => x.id === id); if (!r) return;
  r.imgs = [...(r.imgs || []), ...add]; if (r.post1) r.stale = true;
  pubSave(L); pubDlg(id);
  if (add.some((x) => !x.up)) toast('圖片已存在這台，但上傳雲端失敗：排入排程時會再試一次');
});

// 修改欄位就存（改時間或模板後，已排程的要重新排）
document.addEventListener('change', (e) => {
  const f = e.target.dataset?.f, id = e.target.dataset?.pid; if (!f || !id) return;
  const L = pubList(), r = L.find((x) => x.id === id); if (!r) return;
  r[f] = e.target.value;
  if (f === 'tpl' || f === 'note') r.stale = !!r.post1;
  pubSave(L);
  if (f === 'at' && r.status === 'sched') pubSync(true);
  if (f === 'tpl' || f === 'at') { const dlg = $('#dlg'); if (!dlg.open) pubDraw(); }
  if ((f === 'post1' || f === 'post2') && $('#dlg').open) pubDlg(id);   // 改完重新檢查
});
// 視窗關掉時更新清單
$('#dlg')?.addEventListener('close', () => { if (location.hash === '#publist') pubDraw(); });

Object.assign(ACT, {
  async pubAdd(b) {
    try {
      const x = await pubMake(b), L = pubList();
      if (L.some((r) => r.url === x.url && r.status !== 'posted')) { toast('已經在發布清單裡了'); return; }
      L.push({ id: 'pub_' + uid(), ...x, tpl: store.get('thTpl', ''), at: '', status: 'wait', post1: '', post2: '', createdAt: new Date().toISOString() });
      pubSave(L); b.textContent = '✓ 已加入清單';
      toast(`已加入發布清單（共 ${L.filter((r) => r.status !== 'posted').length} 筆）`);
    } catch (e) { toast(e.message || String(e)); }
  },
  pubFill() {
    const L = pubList(), gap = Number($('#pubGap').value) || 120; let t = pubWhen($('#pubFrom').value);
    if (!t) { toast('請先選開始時間'); return; }
    let n = 0; for (const r of L) if (r.status !== 'posted' && !r.at) { r.at = pubLocal(new Date(t)); t += gap * 60e3; n++; }
    pubSave(L); pubDraw(); toast(n ? `已幫 ${n} 篇排上時間，確認後按「排入排程」` : '每一篇都已經有時間了');
  },
  async pubSchedule(b) {
    const L = pubList(), now = Date.now();
    const ready = L.filter((r) => r.status !== 'posted' && !['gen', 'sent'].includes(r.status) && r.at);
    if (!ready.length) { toast('請先幫每一篇設定發布時間'); return; }
    const past = ready.filter((r) => pubWhen(r.at) < now - 60e3);
    if (past.length && !confirm(`有 ${past.length} 篇的時間已經過了，排入後會馬上依序發布。確定嗎？`)) return;
    ready.forEach((r) => { r.status = 'sched'; r.err = ''; });
    pubSave(L);
    if (!pubIsHost()) {
      const h = pubHost(); b.disabled = true;
      if (await pubImgEnsure(ready)) { b.disabled = false; pubSave(L); toast('有圖片傳不到雲端，發文電腦會拿不到：請檢查網路後再按一次「排入排程」'); ready.forEach((x) => { x.status = 'wait'; }); pubSave(L); pubDraw(); return; }
      pubSave(L); await syncNow(); b.disabled = false; pubDraw();
      toast(!h ? `已排入 ${ready.length} 篇，但還沒有發文電腦：請在要發文的電腦打開發布清單按「設為發文電腦」` : syncDirty ? '同步失敗，請按右上角同步再試一次' : `已排入 ${ready.length} 篇並同步，「${h.name}」一分鐘內會接手`);
      return;
    }
    if (await pubSync()) { toast(`已排入 ${ready.length} 篇，時間到會自動發布`); }
    else { ready.forEach((r) => { r.status = 'wait'; }); pubSave(L); }
    pubDraw();
  },
  async pubGenOne(b) {
    const L = pubList(), r = L.find((x) => x.id === b.dataset.id); if (!r) return;
    try { await pubGen(r, b); r.err = ''; r.stale = false; } catch (e) { r.err = e.message || String(e); }
    pubSave(L); if ($('#dlg').open) pubDlg(r.id); else pubDraw();
  },
  pubEdit(b) { pubDlg(b.dataset.id); },
  pubImgDel(b) {
    const L = pubList(), r = L.find((x) => x.id === b.dataset.id); if (!r) return;
    r.imgs = (r.imgs || []).filter((x) => x.id !== b.dataset.img); if (r.post1) r.stale = true;
    pubImgDrop([b.dataset.img]); pubSave(L); pubDlg(r.id);
  },
  // 測試連線：寫一個 ping 到雲端，發文電腦一分鐘內會同步到並回應 pong；這頁每 10 秒看一次，最多等 2 分半
  async pubPing(b) {
    const h = pubHost(); if (!h) return;
    const t = Date.now(); store.set('pubHost', { ...h, ping: t }); markDirty();
    b.disabled = true; pubPingMsg = '⏳ 測試中…（發文電腦約一分鐘內回應）'; pubListRedraw();
    for (let k = 0; k < 16; k++) {
      await syncNow();
      if ((pubHost()?.pong || 0) >= t) { pubPingMsg = `<span class="ok">✅ 連線正常（${Math.round((Date.now() - t) / 1000)} 秒回應）</span>`; pubListRedraw(); return; }
      if (syncDirty && k === 0) { pubPingMsg = '<span class="err">❌ 這支裝置同步失敗，請檢查網路或存取碼</span>'; pubListRedraw(); return; }
      await new Promise((ok) => setTimeout(ok, 10e3));
    }
    pubPingMsg = '<span class="err">❌ 2 分半內沒有回應：發文電腦可能關機、Chrome 或 Tomatopick 網頁沒開</span>'; pubListRedraw();
  },
  pubClaim() {
    const h = pubHost(), mine = pubIsHost();
    if (!mine && h && !confirm(`目前的發文電腦是「${h.name}」。改由這台負責發文？（那台會停止發文）`)) return;
    const name = prompt('幫這台電腦取個名字（手機上會顯示）', mine ? h.name : '家裡電腦'); if (name === null) return;
    pubClaim(name.trim().slice(0, 20) || '發文電腦'); toast('這台就是發文電腦了');
  },
  pubView(b) { store.set('pubView', b.dataset.v); pubDraw(); },
  async pubGenAll(b) {
    const L = pubList(), todo = L.filter((r) => r.status !== 'posted' && !['gen', 'sent'].includes(r.status) && (!r.post1 || r.stale));
    if (!todo.length) { toast('每一篇都已經產生了'); return; }
    b.disabled = true;
    for (let k = 0; k < todo.length; k++) {
      b.textContent = `產生中 ${k + 1}/${todo.length}…`;
      const r = todo[k];
      try { await pubGen(r, null); r.err = ''; r.stale = false; } catch (e) { r.err = e.message || String(e); }
      pubSave(L); pubDraw();
    }
    toast('全部產生好了，可以逐篇檢查修改');
  },
  async pubNow(b) {
    if (!pubExt()) { toast('還沒安裝擴充功能，請先到「串文發布」頁照步驟安裝'); return; }
    if (!confirm('現在就發布這一篇到 Threads？（會倒數 5 秒，可在 Threads 右上角取消）')) return;
    await pubRun(b.dataset.id, b);
  },
  async pubDel(b) {
    const L = pubList(), r = L.find((x) => x.id === b.dataset.id); if (!r) return;
    if (!confirm(`從發布清單移除「${r.name}」？`)) return;
    pubImgDrop([...(r.imgs || []), ...(r.imgOut || [])].map((x) => x.id));
    pubSave(L.filter((x) => x !== r)); if (r.status === 'sched') await pubSync(true); pubDraw();
  },
  pubClearDone() { const L = pubList(); pubImgDrop(L.filter((r) => r.status === 'posted').flatMap((r) => [...(r.imgs || []), ...(r.imgOut || [])].map((x) => x.id))); pubSave(L.filter((r) => r.status !== 'posted')); pubDraw(); },
});

// 從其他頁回來時更新結果；擴充功能發完一篇會通知這頁
window.addEventListener('focus', () => { if (location.hash === '#publist') pubPull(); });

VIEWS.push('publist');
RENDER.publist = renderPublist;

// 擴充功能定時叫醒：?run=ID → 產生串文並送去發布
(() => {
  const q = new URLSearchParams(location.search), id = q.get('run'); if (!id) return;
  window.pubRunTab = true;
  history.replaceState(null, '', location.pathname + '#publist');
  let n = 0; const go = () => { if (!pubExt() && n++ < 20) { setTimeout(go, 300); return; } route(); pubRun(id); };
  setTimeout(go, 300);
})();
if (location.hash === '#publist' && !location.search.includes('run=')) route();

// 打開網站同步完：裝了擴充功能的電腦，沒有發文電腦就自動設為這台；不是發文電腦的就清掉自己的定時器（避免兩台都發）
firstSync.then(() => {
  if (!pubExt() || thMobile() || window.pubRunTab) return;
  if (!pubHost()) pubClaim('發文電腦'); else pubSync(true);
});
