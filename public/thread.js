'use strict';
/* ========== 串文發布：分潤連結＋圖片 → 第一則貼文、要發的圖片、橋接頁連結、第二則串文 ==========
 * 串文架構固定（模板 A 活動／優惠券預告、模板 C 收藏清單），由 /api/ai 的 thread_post 產生；
 * AI 在第二則留 {{BRIDGE_URL}}，這裡換成橋接網址，最後一行固定為「本篇含蝦皮／酷澎分潤連結」。
 * 用到 app.js 的共用函式（$、esc、ai、bridgeApi、drawBridge、items、save 等）。
 * 產生後會在「發布清單」建立（或沿用同一個分潤連結的）商品，橋接頁存在該商品上，之後可在卡片上「編輯預覽圖」。
 */
const TH_MAX = 4;
const th = { imgs: [], for: '' };   // imgs：[{ name, ai, br, post }]：給 AI（長邊 1024）、橋接預覽圖（1200）、要發的圖（2048）
const TOKEN = '{{BRIDGE_URL}}';

function thCanvas(im, max) {
  const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, s = Math.min(1, max / Math.max(iw, ih)), cv = document.createElement('canvas');
  cv.width = Math.round(iw * s); cv.height = Math.round(ih * s);
  const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(im, 0, 0, cv.width, cv.height);
  return cv;
}
const thItem = () => items.find((x) => x.id === store.get('thLast', ''));
const thMall = (i) => (mallOf(i?.aff) === 'coupang' ? '酷澎' : '蝦皮');
const thDisc = (i) => `本篇含${thMall(i)}分潤連結`;
// 第二則：把 {{BRIDGE_URL}} 換成橋接網址（AI 漏掉就放在揭露句前），最後一行固定為揭露句
function thPost2(i) {
  const url = bridgeShareUrl(i) || '（橋接頁尚未建立）', disc = thDisc(i);
  let lines = String(i.thread?.post2 || '').split('\n').map((x) => x.trimEnd()).filter((x) => !/^本篇含.{0,6}分潤連結$/.test(x.trim()));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.some((x) => x.includes(TOKEN))) lines.push(TOKEN);
  return [...lines.map((x) => x.split(TOKEN).join(url)), disc].join('\n');
}

function renderThread() {
  const el = $('#thBody'); if (!el) return;
  const keep = { url: $('#thUrl')?.value ?? '', note: $('#thNote')?.value ?? '' };
  el.innerHTML = `<div class="card th-form">
    <label>分潤連結（蝦皮或酷澎）<input id="thUrl" type="url" maxlength="2000" placeholder="https://s.shopee.tw/… 或 https://link.coupang.com/…" value="${esc(keep.url)}"></label>
    <p class="err" id="thUrlErr" hidden></p>
    <div class="th-up">
      <label class="btn">${th.imgs.length ? '重新選擇圖片' : '選擇圖片'}<input class="vh" type="file" id="thPhoto" accept="image/*" multiple></label>
      <span class="muted">優惠活動頁、優惠券或商品頁截圖，最多 ${TH_MAX} 張；AI 會挑一張最清楚的當封面</span>
    </div>
    <p class="err" id="thPhotoErr" hidden></p>
    ${th.imgs.length ? `<div class="th-thumbs">${th.imgs.map((m, k) => `<figure><img data-k="${k}" alt="圖片 ${k + 1}"><figcaption>圖 ${k + 1}</figcaption></figure>`).join('')}</div>` : ''}
    <label>補充說明（選填，例如活動名稱；數字與期限仍以圖片為準）<input id="thNote" maxlength="300" value="${esc(keep.note)}"></label>
    <div class="acts"><button type="button" class="pri" id="thGoBtn" data-act="thGo">產生串文</button></div>
  </div>
  <div id="thOut">${thOutHtml()}</div>`;
  $$('.th-thumbs img').forEach((im) => { im.src = th.imgs[+im.dataset.k].ai.toDataURL('image/jpeg', 0.7); });
  thFill();
}
function thOutHtml() {
  const i = thItem(), t = i?.thread; if (!t?.post1) return '';
  const url = bridgeUrl(i), id = esc(i.id), list = (a) => a.map((x) => `<li>${esc(x)}</li>`).join('');
  return `<div class="card th-out">
    <h2>產生結果：${esc(i.name)} <span class="th-tpl">模板 ${esc(t.template === 'C' ? 'C 收藏清單' : 'A 活動／優惠券預告')}</span></h2>
    ${t.warnings?.length ? `<div class="th-warn"><b>⚠️ 發文前請確認</b><ul>${list(t.warnings)}</ul></div>` : ''}
    <h3>① 第一則貼文（附圖、不放連結）</h3>
    <textarea id="thPost" rows="10"></textarea>
    <div class="acts"><button type="button" data-act="thCopy" data-t="thPost">複製第一則</button></div>
    <h3>② 要發的圖片</h3>
    <img class="th-img" id="thImg" alt="要發在第一則貼文的圖片">
    <div class="acts"><button type="button" data-act="thDl">下載圖片</button></div>
    <h3>③ 橋接頁連結</h3>
    ${url ? `<p class="th-url">${esc(url.replace(/^https?:\/\//, ''))}</p>
    <img class="th-og" id="thOg" alt="連結預覽圖">
    <div class="acts"><button type="button" data-act="thCopyUrl">複製橋接網址</button><button type="button" data-act="brOpen" data-id="${id}">編輯預覽圖</button></div>`
    : `<p class="err">橋接頁還沒建立成功。<button type="button" data-act="brOpen" data-id="${id}">手動建立橋接頁</button></p>`}
    <h3>④ 第二則串文（說明＋橋接頁連結＋揭露句）</h3>
    <textarea id="thReply" rows="7"></textarea>
    <div class="acts"><button type="button" data-act="thCopy" data-t="thReply">複製第二則</button></div>
    ${t.facts?.length ? `<details class="th-facts"><summary>AI 從圖片讀到、文案用到的數字與日期</summary><ul>${list(t.facts)}</ul></details>` : ''}
    <p class="hint">發文順序：先發第一則（貼上文字＋附上圖片），再到自己的貼文底下回覆第二則。已加入「發布清單」，狀態為「已產文案」，發出去後記得改成「已發布」。</p>
    <div class="acts"><button type="button" data-act="thNew">做下一則</button></div>
  </div>`;
}
// 文字與圖片用 JS 填入（避免把長文字塞進 HTML 屬性；CSP 也不允許行內樣式）
function thFill() {
  const i = thItem(); if (!i?.thread?.post1) return;
  const p = $('#thPost'); if (p) p.value = i.thread.post1;
  const r = $('#thReply'); if (r) r.value = thPost2(i);
  const sel = th.for === i.id ? th.imgs[i.thread.sel] : null;
  const im = $('#thImg'); if (im) im.src = sel ? sel.post.toDataURL('image/jpeg', 0.85) : i.bridge?.photo ? `/s/${i.bridge.code}/src.jpg?v=${i.bridge.at || ''}` : '';
  const og = $('#thOg'); if (og && i.bridge?.code) og.src = `/s/${i.bridge.code}/og.jpg?v=${i.bridge.at || ''}`;
}

function thLoad(files) {
  const e = $('#thPhotoErr'), bad = (m) => { e.textContent = m; e.hidden = false; };
  const list = [...(files || [])].filter((f) => /^image\//.test(f.type));
  if (!list.length) return bad('請選擇圖片檔');
  if (list.some((f) => f.size > 20e6)) return bad('有圖片太大（每張上限 20MB）');
  const use = list.slice(0, TH_MAX);
  Promise.all(use.map((f) => new Promise((ok, no) => {
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => { ok({ name: f.name, ai: thCanvas(im, 1024), br: thCanvas(im, 1200), post: thCanvas(im, 2048) }); URL.revokeObjectURL(url); };
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error(f.name)); };
    im.src = url;
  }))).then((arr) => {
    th.imgs = arr; th.for = ''; renderThread();
    if (list.length > TH_MAX) toast(`最多 ${TH_MAX} 張，只用前 ${TH_MAX} 張`);
  }).catch((er) => bad(`「${er.message}」讀不出來，請換一張（建議 JPG／PNG）`));
}

Object.assign(ACT, {
  async thGo(b) {
    const url = $('#thUrl').value.trim(), note = $('#thNote').value.trim();
    const eu = $('#thUrlErr'), ep = $('#thPhotoErr');
    const errU = !url ? '請輸入分潤連結' : !okDest(url) ? '只支援蝦皮或酷澎的分潤連結（shopee／shp.ee／coupang）' : '';
    eu.textContent = errU; eu.hidden = !errU; ep.textContent = th.imgs.length ? '' : '請選擇圖片'; ep.hidden = !!th.imgs.length;
    if (errU) { $('#thUrl').focus(); return; } if (!th.imgs.length) return;
    const out = $('#thOut'); loading(out);
    let o;
    try {
      // 分潤連結不送給 AI：只送圖片、選填補充說明與平台名稱
      const images = th.imgs.map((m) => ({ mime: 'image/jpeg', data: m.ai.toDataURL('image/jpeg', 0.8).split(',')[1] }));
      const j = await ai('thread_post', { note, mall: mallOf(url), images }, b);
      o = j.json || looseJSON(j.text);
      if (!o || typeof o.post1?.text !== 'string' || !o.post1.text.trim() || typeof o.post2?.text !== 'string') throw new Error('AI 回傳的格式有誤，請再按一次「產生串文」');
    } catch (e) { showErr(out, e); return; }
    const str = (v, n) => String(v ?? '').trim().slice(0, n), arr = (a) => (Array.isArray(a) ? a : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 12);
    const k = Number.isInteger(o.image?.selected_index) && o.image.selected_index >= 0 && o.image.selected_index < th.imgs.length ? o.image.selected_index : 0;
    const title = str(o.image?.title, 24).replace(/[\s。，、！？!?,.]+$/g, ''), subtitle = str(o.image?.subtitle, 40);
    const name = title || note.slice(0, 40) || '串文發布';
    // 同一個分潤連結沿用清單裡的同一筆，否則新增一筆手動商品
    const now = new Date().toISOString();
    let i = items.find((x) => x.aff === url && !isShop(x));
    if (!i) { i = { id: 'man_' + uid(), manual: true, name, price: 0, category: '未分類', aff: url, shop: '', platform: 'threads', status: 'todo', queuedAt: now, createdAt: now, note: '' }; items.push(i); }
    i.thread = { template: o.template === 'C' ? 'C' : 'A', post1: str(o.post1.text, 1500), post2: str(o.post2.text, 800), title, subtitle, sel: k, facts: arr(o.facts_used), warnings: arr(o.warnings), at: now };
    setStatus(i, 'copy'); i.aiAt = now;
    store.set('thLast', i.id); th.for = i.id; save.i();
    // 橋接頁：用 AI 挑的封面圖＋圖上標題、副標做預覽圖（之後可在卡片上「編輯預覽圖」改模板）
    const img = th.imgs[k].br, cv = document.createElement('canvas'); cv.width = 1200; cv.height = 630;
    const head = title || name, style = i.bridge?.style || 'classic';
    drawBridge(cv, { style, head, sub: subtitle, name: i.name, kind: 'item', img, fit: 'contain', photoOnly: false, hideName: true });
    const desc = noTags(i.thread.post1).replace(/\s+/g, ' ').slice(0, 300);
    try {
      const r = await bridgeApi({ action: 'save', code: i.bridge?.code || '', slug: slugify(head), kind: 'item', title: head, desc, dest: url, image: cv.toDataURL('image/jpeg', 0.88), photo: img.toDataURL('image/jpeg', 0.85) }, b);
      i.bridge = { code: r.code, at: r.at, title: head, head, sub: subtitle, desc, style, photo: true, photoOnly: false, fit: 'contain', showName: false, slug: r.slug || undefined };
      save.i(); toast('串文與橋接頁都產生好了');
    } catch (e) { toast(`文案已產生，但橋接頁建立失敗：${e.message}`); }
    $('#thOut').innerHTML = thOutHtml(); thFill();
  },
  thCopy(b) { copy($(`#${b.dataset.t}`)?.value.trim(), b); },
  thCopyUrl(b) { const i = thItem(); if (i) copy(bridgeShareUrl(i), b); },
  thDl() {
    const i = thItem(), sel = th.for === i?.id ? th.imgs[i.thread.sel] : null;
    const a = document.createElement('a'); a.download = `${slugify(i?.thread?.title || i?.name || 'post') || 'post'}.jpg`;
    if (sel) { sel.post.toBlob((bl) => { a.href = URL.createObjectURL(bl); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/jpeg', 0.92); }
    else if (i?.bridge?.photo) { a.href = `/s/${i.bridge.code}/src.jpg`; a.click(); }
    else toast('找不到圖片，請重新選擇圖片後再產生');
  },
  thNew() { store.set('thLast', ''); th.imgs = []; th.for = ''; const u = $('#thUrl'), n = $('#thNote'); if (u) u.value = ''; if (n) n.value = ''; renderThread(); window.scrollTo(0, 0); },
});

document.addEventListener('change', (e) => { if (e.target.id === 'thPhoto') thLoad(e.target.files); });

VIEWS.push('thread');
RENDER.thread = renderThread;
if (location.hash === '#thread') route();
