'use strict';
/* ========== 趨勢貼文：文章 → 5 件建議商品 → 使用者選一件 → 附圖片、寫串文 ==========
 * 1. /api/article 讀文章（讀不到時可直接貼上內文）
 * 2. 找建議商品：/api/ai trend_suggest 給 3 個酷澎搜尋關鍵字（文章不適合帶貨時會停下來）
 *    → 用關鍵字搜尋酷澎（每個最多 10 件）→ trend_choose 從候選挑 5 件建議商品
 * 3. 使用者選一件，選填最多 4 張圖片，按「產生串文」：trend_write 寫第一則與第二則（AI 只放 {{LINK_1}}），
 *    同時用 thread_marks 幫圖片加標註；這裡產生酷澎推廣連結換上去（推廣連結不送給 AI）
 * 圖片與標註編輯共用 thread.js 的編輯器（依目前頁面切換，兩頁的圖片互不影響）。
 */
const tr = { art: store.get('trArt', null), sug: store.get('trSug', null) };   // art：{ url, title, site, date, text }；sug：{ url, kws, cands, picks, sel, warnings }
const trItem = () => items.find((x) => x.id === store.get('trLast', ''));
const trStr = (v, n) => String(v ?? '').trim().slice(0, n);
const trArr = (a, n = 12) => (Array.isArray(a) ? a : []).map((x) => trStr(x, 200)).filter(Boolean).slice(0, n);
const trSaveSug = () => store.set('trSug', tr.sug);
const trSel = () => tr.sug?.picks?.find((p) => p.id === tr.sug.sel) || null;

// 第二則：把 {{LINK_n}} 換成推廣連結；AI 漏掉就補在最後（不加「本篇含分潤連結」）
// 使用者要求：文案不出現資料來源、出處（AI 偶爾還是會寫，整行去掉）
const trNoSrc = (t) => String(t ?? '').split('\n').filter((x) => !/資料來源|^\s*[（(]?\s*(來源|出處|參考資料)\s*[：:]/.test(x)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
function trPost2(i) {
  const picks = i.trend?.picks || [], used = new Set();
  let lines = thNoAff(String(i.thread?.post2 || '').replace(/\r/g, '')).split('\n').map((x) => x.trimEnd()).filter((x) => !/^本篇含.{0,6}分潤連結$/.test(x.trim()));
  lines = lines.map((x) => x.replace(/\{\{\s*LINK_(\d+)\s*\}\}/g, (m, n) => { const p = picks[+n - 1]; used.add(+n - 1); return p?.link || '（這件商品沒有推廣連結）'; }));
  picks.forEach((p, k) => { if (!used.has(k) && p.link) lines.push(`${p.short || p.name}${p.why ? `｜${p.why}` : ''}`, p.link); });
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join('\n');
}

/* ---------- 畫面 ---------- */
function trRender() {
  const el = $('#trendBody'); if (!el) return;
  const to = $('#thOut'); if (to) to.innerHTML = '';   // 串文發布頁的圖片編輯區先清掉，避免畫布重複
  const keep = { url: $('#trUrl')?.value ?? tr.art?.url ?? '', text: $('#trText')?.value ?? tr.art?.text ?? '', note: $('#trNote')?.value ?? '' };
  const a = tr.art && tr.art.url === keep.url ? tr.art : null;
  el.innerHTML = `<div class="card th-form">
    <h2>① 文章</h2>
    <label>文章連結<input id="trUrl" type="url" maxlength="2000" placeholder="https://… 新聞、部落格或趨勢文章" value="${esc(keep.url)}"></label>
    <div class="acts"><button type="button" data-act="trFetch">讀取文章</button></div>
    <p class="err" id="trUrlErr" hidden></p>
    ${a?.title ? `<p class="hint">📰 ${esc(a.title)}${a.site && !a.title.includes(a.site) ? `｜${esc(a.site)}` : ''}${a.date ? `｜${esc(a.date.slice(0, 10))}` : ''}</p>` : ''}
    <label>文章內容（讀取後可修改；網站擋程式讀取時，直接把文章貼在這裡）<textarea id="trText" rows="8" maxlength="9000"></textarea></label>
    <div class="acts"><button type="button" class="pri" data-act="trSuggest">找建議商品</button></div>
  </div>
  <div id="trSugBox">${trSugHtml()}</div>
  <div id="trWriteBox">${trWriteHtml()}</div>
  <div id="trOut">${trOutHtml()}</div>`;
  $('#trText').value = keep.text;
  const sm = $('#trSum'); if (sm) sm.value = tr.sug?.summary || '';
  const n = $('#trNote'); if (n) n.value = keep.note;
  $$('.th-thumbs img[data-trk]').forEach((im) => { im.src = th.imgs[+im.dataset.trk].ai.toDataURL('image/jpeg', 0.7); });
  trFill();
}
// ② 建議商品（選一件）
function trSugHtml() {
  const g = tr.sug; if (!g) return '';
  const picks = g.picks || [];
  return `<div class="card">
    <h2>② 選一件要推的商品</h2>
    ${g.summary != null ? `<label>文章重點（AI 整理，可修改；寫串文只用這份重點，速度比較快）<textarea id="trSum" rows="6" maxlength="2000"></textarea></label>` : ''}
    ${g.warnings?.length ? `<div class="th-warn"><ul>${g.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
    ${picks.length ? `<div class="cards">${picks.map((p, k) => { const on = g.sel === p.id; return `<article class="pc cp-pc tr-sug${on ? ' on' : ''}">
      ${p.img ? `<img class="cp-img" src="${esc(p.img)}" alt="" loading="lazy">` : ''}
      <div class="pc-top"><span><span class="rk${k < 3 ? ' hot' : ''}">建議 ${k + 1}</span></span>${p.rocket ? '<span class="tag cp-rocket">火箭配送</span>' : ''}</div>
      <h3>${esc(p.short || p.name)}</h3>
      <p class="muted sm">${esc(p.name)}</p>
      ${p.why ? `<p class="sm">${esc(p.why)}</p>` : ''}
      <div class="pc-row"><b class="price">$${fmt(p.price)}</b><span class="muted sm">搜尋：${esc(p.kw || '')}</span></div>
      <div class="acts"><button type="button" class="${on ? 'pri' : ''}" data-act="trPick" data-id="${esc(p.id)}" aria-pressed="${on}">${on ? '✓ 已選這件' : '選這件'}</button><a class="btn-link" href="https://www.tw.coupang.com/products/${esc(p.id)}" target="_blank" rel="noopener noreferrer">商品頁</a></div>
    </article>`; }).join('')}</div>` : '<p class="empty">這次沒有找到合適的商品，可以換關鍵字再找一次。</p>'}
    <label class="tr-kws">搜尋關鍵字（用、或逗號分開，可修改後重新找）<input id="trKws" maxlength="80" value="${esc((g.kws || []).map((k) => k.kw).join('、'))}"></label>
    ${g.kws?.some((k) => k.why) ? `<p class="hint">${g.kws.filter((k) => k.why).map((k) => `${esc(k.kw)}：${esc(k.why)}`).join('｜')}</p>` : ''}
    <div class="acts"><button type="button" data-act="trResuggest">重新找建議商品</button></div>
  </div>`;
}
// ③ 附圖片、寫串文（選好商品後才出現）
function trWriteHtml() {
  const p = trSel(); if (!p) return '';
  return `<div class="card th-form">
    <h2>③ 附圖片、寫串文</h2>
    <p>要推的商品：<b>${esc(p.short || p.name)}</b> <span class="muted sm">$${fmt(p.price)}</span></p>
    <div class="th-up">
      <label class="btn">${th.imgs.length ? '重新選擇圖片' : '選擇圖片'}<input class="vh" type="file" id="trPhoto" accept="image/*" multiple></label>
      <span class="muted">要跟貼文一起發的圖片（選填），最多 ${TH_MAX} 張，產生後可加字、編輯</span>
    </div>
    <p class="err" id="trPhotoErr" hidden></p>
    ${th.imgs.length ? `<div class="th-thumbs">${th.imgs.map((m, k) => `<figure><img data-trk="${k}" alt="圖片 ${k + 1}"><figcaption>圖 ${k + 1}</figcaption></figure>`).join('')}</div>` : ''}
    <label>補充說明（選填，例如想強調的角度、目標族群）<input id="trNote" maxlength="300"></label>
    <div class="acts"><button type="button" class="pri" data-act="trGo">產生串文</button></div>
  </div>`;
}
function trPicsHtml(i) {
  return i.thread?.pics?.length ? thPicsHtml(i) : '<p class="muted">沒有上傳圖片（選填）。要加圖片，請在上方選擇圖片後重新產生。</p>';
}
function trOutHtml() {
  const i = trItem(), t = i?.thread, g = i?.trend; if (!t?.post1) return '';
  const list = (a) => a.map((x) => `<li>${esc(x)}</li>`).join('');
  const p = g?.picks?.[0];
  return `<div class="card th-out">
    <h2>產生結果：${esc(i.name)}</h2>
    ${t.warnings?.length ? `<div class="th-warn"><b>⚠️ 發文前請確認</b><ul>${list(t.warnings)}</ul></div>` : ''}
    <h3>① 第一則貼文（不放連結）</h3>
    <textarea id="trPost1" rows="10"></textarea>
    <div class="acts"><button type="button" data-act="thCopy" data-t="trPost1">複製第一則</button></div>
    <h3>② 要發的圖片</h3>
    <div id="trPics">${trPicsHtml(i)}</div>
    ${p ? `<h3>③ 推的商品</h3>
    <p><b>${esc(p.short || p.name)}</b> <span class="muted sm">${esc(p.name)}</span></p>
    <p class="th-url">${p.link ? esc(p.link.replace(/^https?:\/\//, '')) : '<span class="err">這件商品沒有拿到推廣連結（部分商品不開放分潤）</span>'}</p>
    <div class="acts"><button type="button" data-act="cpCopy" data-p="promo" data-id="${esc(p.id)}">複製推廣連結</button><a class="btn-link" href="https://www.tw.coupang.com/products/${esc(p.id)}" target="_blank" rel="noopener noreferrer">商品頁</a></div>` : ''}
    <h3>④ 第二則串文（商品＋推廣連結）</h3>
    <textarea id="trPost2" rows="6"></textarea>
    <div class="acts"><button type="button" data-act="thCopy" data-t="trPost2">複製第二則</button></div>
    <p class="hint">價格會變動，第二則不寫價格；商品價格以酷澎頁面為準。</p>
    ${t.tags?.length ? `<h3>Hashtag（${t.tags.length} 個）</h3>
    <p class="th-tags">${t.tags.map((x) => `<span>${esc(x)}</span>`).join(' ')}</p>
    <div class="acts"><button type="button" data-act="thCopyTags">複製全部 Hashtag</button></div>` : ''}
    ${t.facts?.length ? `<details class="th-facts"><summary>AI 從文章用到的事實與數字</summary><ul>${list(t.facts)}</ul></details>` : ''}
    ${g?.url ? `<p class="hint">文章來源：<a href="${esc(safeUrl(g.url) || '#')}" target="_blank" rel="noopener noreferrer">${esc(g.site || g.url)}</a></p>` : ''}
    <p class="hint">發文順序：第一則只放文字；在同一個編輯頁按「新增到串文」加第二則（商品＋連結＋圖片），兩則一起發佈。這件商品會列進「點擊統計」的各商品成效。</p>
    ${thPubBlock(i, t, 'trend')}
    <div class="acts"><button type="button" data-act="trNew">做下一則</button></div>
  </div>`;
}
function trFill() {
  const i = trItem(); if (!i?.thread?.post1) return;
  const a = $('#trPost1'); if (a) a.value = trNoSrc(thNoAff(i.thread.post1));
  const b = $('#trPost2'); if (b) b.value = trPost2(i);
  if (thHas(i)) (i.thread.pics || []).forEach((q) => thDraw(q.k));
}
// 圖片編輯（thread.js 的 thRedrawOut 在這頁會呼叫這裡）
function trRedrawPics() {
  const i = trItem(), el = $('#trPics'); if (!i || !el) return;
  const y = window.scrollY; el.innerHTML = trPicsHtml(i);
  if (thHas(i)) (i.thread.pics || []).forEach((q) => thDraw(q.k));
  window.scrollTo(0, y);
}
const trRedraw = () => { const y = window.scrollY; trRender(); window.scrollTo(0, y); };

/* ---------- 流程 ---------- */
// AI 回傳格式不對或逾時（504）就自動再試一次
async function trAsk(task, payload, btn, ok) {
  for (let k = 0; k < 2; k++) {
    try { const r = await ai(task, payload, btn), v = r.json || looseJSON(r.text); if (v && ok(v)) return v; }
    catch (e) { if (e.status !== 504 || k) throw e; }
  }
  throw new Error('AI 目前比較忙，回傳的格式不完整（已自動重試一次），請稍等一下再試');
}
// 用關鍵字搜尋酷澎，合併成候選清單（最多 30 件，不重複）
async function trSearch(kws) {
  const out = [], seen = new Set(), fail = [];
  for (const kw of kws.slice(0, 3)) {
    try {
      const j = await cpApi('search', { keyword: kw });
      for (const p of (j.data?.productData || []).map(cpProd)) if (!seen.has(p.id) && out.length < 30) { seen.add(p.id); out.push({ ...p, kw }); }
    } catch (e) { fail.push(kw); }
  }
  return { list: out, fail };
}
// AI 從候選挑 5 件建議商品
async function trChoose(title, text, cands) {
  if (!cands.length) return { picks: [], warnings: ['酷澎搜尋不到相關商品，可以換關鍵字再找一次'] };
  const v = await trAsk('trend_choose', { title, text: text.slice(0, 1500), products: cands.map((p) => ({ name: p.name, rocket: p.rocket })) }, null, (x) => Array.isArray(x.picks));
  const seen = new Set(), picks = [];
  for (const x of v.picks) {
    const k = Number(x?.i), p = cands[k];
    if (!Number.isInteger(k) || !p || seen.has(p.id) || picks.length >= 5) continue;
    seen.add(p.id); picks.push({ ...p, short: trStr(x.short, 24), why: trStr(x.why, 40) });
  }
  return { picks, warnings: trArr(v.warnings) };
}
// AI 整理的文章重點：陣列或字串 → 每點一行
const trSumFrom = (x) => (Array.isArray(x) ? x : String(x || '').split('\n')).map((t) => trStr(t, 80).replace(/^[・•\-\d.、\s]+/, '')).filter(Boolean).slice(0, 10).map((t) => '・' + t).join('\n');
const trKwsFrom = (s) => [...new Set(String(s || '').split(/[、,，\s]+/).map((x) => x.trim()).filter((x) => x.length >= 1 && x.length <= 20))].slice(0, 3);
const trArt = () => { const url = $('#trUrl').value.trim(); return { ...(tr.art && tr.art.url === url ? tr.art : { title: '', site: '', date: '' }), url, text: $('#trText').value.trim() }; };
const trBusy = (b, t) => { const label = b.textContent; b.disabled = true; b.textContent = t; return () => { b.disabled = false; b.textContent = label; }; };

Object.assign(ACT, {
  async trFetch(b) {
    const url = $('#trUrl').value.trim(), e = $('#trUrlErr');
    const bad = (m) => { e.textContent = m; e.hidden = !m; };
    if (!/^https?:\/\//i.test(url)) { bad('請輸入 http:// 或 https:// 開頭的文章連結'); $('#trUrl').focus(); return; }
    bad('');
    const h = { 'Content-Type': 'application/json' }; if (S.accessCode) h['x-access-code'] = S.accessCode;
    const done = trBusy(b, '讀取中…');
    try {
      const r = await fetch('/api/article', { method: 'POST', headers: h, body: JSON.stringify({ url }) });
      let j; try { j = await r.json(); } catch { j = { ok: false, error: `伺服器回應格式錯誤（HTTP ${r.status}）` }; }
      if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
      tr.art = { url, title: trStr(j.title, 200), site: trStr(j.site, 60), date: trStr(j.date, 40), text: trStr(j.text, 9000) };
      store.set('trArt', tr.art);
      $('#trText').value = tr.art.text;
      done(); trRender(); toast('文章讀取好了，可以按「找建議商品」');
    } catch (er) { done(); bad(er instanceof TypeError ? '無法連線到伺服器，請檢查網路' : er.message); }
  },
  async trSuggest(b) {
    const a = trArt(), e = $('#trUrlErr');
    if (a.text.length < 60) { e.textContent = '請先按「讀取文章」，或把文章內容貼到「文章內容」（至少 60 字）'; e.hidden = false; $('#trText').focus(); return; }
    e.hidden = true;
    const box = $('#trSugBox'), done = trBusy(b, '找商品中…');
    box.innerHTML = '<div class="card loading">AI 正在看文章、到酷澎找建議商品，約需 10–30 秒…</div>';
    try {
      const v = await trAsk('trend_suggest', { title: a.title, text: a.text }, null, (x) => x.suitable === false || Array.isArray(x.keywords));
      if (v.suitable === false) { tr.sug = null; trSaveSug(); box.innerHTML = `<div class="card th-warn"><b>⚠️ 這篇文章不建議拿來推商品</b><p>${esc(trStr(v.reason, 200) || '主題比較敏感（政治、災難、傷亡、犯罪等），帶貨容易引起反感。')}</p><p class="muted sm">換一篇文章再試一次。</p></div>`; return; }
      const kws = (v.keywords || []).map((k) => ({ kw: trStr(k?.kw ?? k, 20), why: trStr(k?.why, 40) })).filter((k) => k.kw).slice(0, 3);
      const summary = trSumFrom(v.summary), s = await trSearch(kws.map((k) => k.kw)), c = await trChoose(a.title, summary || a.text, s.list);
      tr.sug = { url: a.url, summary, kws, cands: s.list, picks: c.picks, sel: '', warnings: [...(s.fail.length ? [`關鍵字「${s.fail.join('、')}」搜尋失敗`] : []), ...c.warnings] };
      trSaveSug(); trRedraw(); $('#trSugBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast(c.picks.length ? `找到 ${c.picks.length} 件建議商品，選一件要推的` : '沒有找到合適的商品');
    } catch (er) { showErr(box, er); }
    finally { done(); }
  },
  async trResuggest(b) {
    const g = tr.sug; if (!g) return;
    const kws = trKwsFrom($('#trKws')?.value), a = trArt();
    if (!kws.length) { toast('請輸入至少一個搜尋關鍵字'); $('#trKws')?.focus(); return; }
    const done = trBusy(b, '找商品中…');
    try {
      const same = kws.join('、') === (g.kws || []).map((k) => k.kw).join('、');
      let cands = g.cands || [], fail = [];
      if (!same || !cands.length) { const s = await trSearch(kws); cands = s.list; fail = s.fail; }
      const c = await trChoose(a.title, g.summary || a.text, cands);
      tr.sug = { ...g, kws: kws.map((kw) => ({ kw, why: ((g.kws || []).find((k) => k.kw === kw) || {}).why || '' })), cands, picks: c.picks, sel: '', warnings: [...(fail.length ? [`關鍵字「${fail.join('、')}」搜尋失敗`] : []), ...c.warnings] };
      trSaveSug(); trRedraw();
      toast(c.picks.length ? `重新找到 ${c.picks.length} 件建議商品` : '這次沒有找到合適的商品');
    } catch (er) { toast(er.message); }
    finally { done(); }
  },
  trPick(b) {
    if (!tr.sug) return;
    tr.sug.sel = tr.sug.sel === b.dataset.id ? '' : b.dataset.id;   // 再按一次取消
    trSaveSug(); trRedraw();
    if (tr.sug.sel) $('#trWriteBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  async trGo(b) {
    const p = trSel(), a = trArt(), note = ($('#trNote')?.value || '').trim();
    if (!p) { toast('請先選一件要推的商品'); return; }
    if (a.text.length < 60 && !tr.sug?.summary) { toast('文章內容太短，請先讀取文章或貼上內容'); return; }
    const out = $('#trOut'); loading(out); out.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      // 圖片標註與貼文同時產生；標註失敗不影響貼文
      const images = th.imgs.map((m) => ({ mime: 'image/jpeg', data: m.ai.toDataURL('image/jpeg', 0.8).split(',')[1] }));
      const mark = (im) => ai('thread_marks', { images: [im] }).then((r) => { const v = r.json || looseJSON(r.text); if (!v) throw new Error('bad'); return v; });
      const marks = Promise.all(images.map((im) => mark(im).catch(() => mark(im)).catch(() => ({ failed: true }))));
      // 推廣連結先產生（不送給 AI）
      const warnings = []; let link = '';
      try { link = await cpLink('p', p.id); } catch (er) { warnings.push(`拿不到推廣連結：${er.message}`); }
      const v = await trAsk('trend_write', { title: a.title, site: a.site, date: a.date, ...(tr.sug?.summary ? { summary: tr.sug.summary } : { text: a.text }), note, product: { name: p.name, short: p.short, why: p.why } }, b, (x) => String(x.post1 || '').trim() && String(x.post2 || '').trim());
      const mk = await marks;
      const pics = thPicsFrom({ images: [], _marks: mk }, images.length);
      const now = new Date().toISOString(), name = trStr(a.title, 60) || trStr(String(v.post1).split('\n')[0], 40) || '趨勢貼文';
      const pick = { id: p.id, name: p.name, short: p.short, why: p.why, price: p.price, img: p.img, rocket: p.rocket, link };
      const i = { id: 'tr_' + uid(), manual: true, name, price: 0, category: '未分類', aff: '', shop: '', platform: 'threads', status: 'copy', queuedAt: now, createdAt: now, note: '' };
      i.thread = { template: 'T', post1: trNoSrc(lineify(trStr(v.post1, 1500))), post2: trNoSrc(trStr(v.post2, 800)), title: name, pics, facts: trArr(v.facts_used), tags: thTags(v.hashtags), warnings: [...trArr(v.warnings), ...warnings], at: now };
      i.trend = { url: a.url, site: a.site, title: a.title, picks: [pick] };
      if (link) cpPromo(p);
      items.push(i); store.set('trLast', i.id); th.for = i.id; i.aiAt = now;
      thPrep(pics); save.i();
      $('#trOut').innerHTML = trOutHtml(); trFill();
      toast('串文產生好了');
    } catch (er) { showErr(out, er); }
  },
  trNew() {
    store.set('trLast', ''); th.imgs = []; th.for = ''; tr.art = null; tr.sug = null; store.set('trArt', null); trSaveSug();
    const u = $('#trUrl'), t = $('#trText'), n = $('#trNote'); if (u) u.value = ''; if (t) t.value = ''; if (n) n.value = '';
    trRender(); window.scrollTo(0, 0);
  },
});
// 改第一則時存起來
document.addEventListener('input', (e) => {
  if (e.target.id === 'trSum' && tr.sug) { tr.sug.summary = e.target.value; clearTimeout(tr.ss); tr.ss = setTimeout(trSaveSug, 400); }
  if (e.target.id === 'trPost1') { const i = trItem(); if (i?.thread) { i.thread.post1 = e.target.value; clearTimeout(tr.st); tr.st = setTimeout(() => save.i(), 600); } }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'trUrl') { e.preventDefault(); $('[data-act=trFetch]')?.click(); }
});

VIEWS.push('trend');
RENDER.trend = trRender;
