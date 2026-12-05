/* ---------- 發布清單：勾選商品／活動加入清單，設定時間，時間到自動產生串文並發到 Threads ----------
 * 時間到由擴充功能叫醒：擴充功能用 Chrome 的定時器（電腦與 Chrome 要開著），時間到開啟本站 ?run=ID#publist，
 * 這頁產生串文後交給擴充功能，照「自動發布到 Threads」的流程填好兩則並按發佈。
 * 沒有圖片：AI 只依補充說明寫（商品名稱、活動期間等），數字不會亂編。
 * 使用者要求：發布清單不帶入價格，串文也不寫價格。 */
const PUB_ST = { wait: '未排程', sched: '已排程', gen: '產生串文中', sent: '發布中', posted: '已發布', fail: '失敗' };
// 舊資料的補充說明裡有「價格：」那行就拿掉
const pubNoPrice = (t) => String(t || '').split('\n').filter((x) => !/^\s*價格[：:]/.test(x)).join('\n');
const pubList = () => store.get('pubList', []).map((r) => (/^\s*價格[：:]/m.test(r.note || '') ? { ...r, note: pubNoPrice(r.note) } : r));
const pubSave = (L) => store.set('pubList', L);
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
  const once = async () => { const j = await ai('thread_post', { note: `${pubNoPrice(r.note)}
（不要寫任何價格或金額）`, mall: mallOf(r.url), images: [], tpl }, btn); return norm(j.json || looseJSON(j.text)); };
  let o = null;
  try { o = await once(); } catch (e) { if (e.status !== 504) throw e; }
  if (!o) o = await once();   // 格式不完整或逾時：再試一次
  if (!o) throw new Error('AI 回傳的格式不完整，請稍後再試');
  const tp = ['A', 'C', 'D', 'E', 'F'].includes(tpl) ? tpl : (['A', 'C', 'D', 'E', 'F'].includes(o.template) ? o.template : 'A');
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const post2raw = thInline(tp) ? thReplyFor(tp, s(o.kw, 20).replace(/[「」"]/g, '')) : thClean(s(o.p2, 800));
  r.tplUsed = tp;
  r.post1 = thDot(thNoAff(thMeta(thClean(s(o.p1, 1500)), true)));
  r.post2 = thDot(thPost2({ aff: r.url, thread: { post2: post2raw } }));
  r.warn = (Array.isArray(o.warnings) ? o.warnings : []).map((x) => s(x, 200)).filter(Boolean).slice(0, 6);
}

/* ---------- 發文前檢查：有問題就不發，標成失敗並寫原因 ---------- */
function pubCheck(r) {
  const p1 = String(r.post1 || ''), p2 = String(r.post2 || ''), both = `${p1}
${p2}`, bad = [];
  const len = (t) => [...t.replace(/\s/g, '')].length;
  if (len(p1) < 15) bad.push('第一則太短');
  if ([...p1].length > 500) bad.push(`第一則超過 Threads 上限 500 字（${[...p1].length} 字）`);
  if ([...p2].length > 500) bad.push(`第二則超過 Threads 上限 500 字（${[...p2].length} 字）`);
  if (/【[^】]*】|\{\{[^}]*\}\}/.test(both)) bad.push('有沒換掉的【】或 {{ }} 佔位文字');
  const meta = both.match(/補充說明|截圖|圖片|圖一|圖二|沒有提到|未提供|沒有附圖/);
  if (meta) bad.push(`出現說明用的字「${meta[0]}」`);
  if (!r.url || !p2.includes(r.url)) bad.push('第二則沒有分潤連結');
  if (/https?:\/\//.test(p1)) bad.push('第一則有網址（連結只能放第二則）');
  const price = both.match(/NT\$\s?\d|\$\s?\d[\d,]*|\d[\d,]*\s*(元|塊)(?![旦宵素])|售價|定價|原價|特價\s*\d|價格[：:]/);
  if (price) bad.push(`寫了價格「${price[0]}」`);

  // ① 資訊是否符合：數字要在補充說明／商品名稱裡找得到（10 以下的小數字當作「3 件事」這類寫法，不檢查）
  const nums = (t) => (String(t).replace(/https?:\/\/\S+/g, '').replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(\.\d+)?/g) || []).map((x) => String(Number(x)));
  const known = new Set([...nums(r.note || ''), ...nums(r.name || '')]);
  const odd = [...new Set(nums(p1).concat(nums(p2)))].filter((x) => Number(x) > 10 && !known.has(x));
  if (odd.length) bad.push(`有補充說明裡沒有的數字「${odd.slice(0, 3).join('、')}」（可能是 AI 編的）`);
  const promo = both.match(/活動期間|限時|倒數|折價券|優惠券|折扣碼|滿額|買一送一|下殺|\d+\s*折/);
  if (promo && !/活動|優惠|折|券|限時/.test(r.note || '')) bad.push(`提到補充說明沒有的活動或優惠「${promo[0]}」`);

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
  const simp = both.match(/[们这个说为发买卖价东边时会来对么没还进关开现实点优惠质产图样让给觉试员单数号]/);
  if (simp) bad.push(`有簡體字「${simp[0]}」`);
  const rep = both.match(/([\p{Script=Han}A-Za-z])\1{3,}/u);
  if (rep) bad.push(`同一個字連打太多次「${rep[0]}」`);
  return bad;
}

/* ---------- 送到 Threads（擴充功能自動填好兩則並按發佈） ---------- */
async function pubSend(r) {
  const res = await pubAsk('threads-post', { post1: r.post1, post2: r.post2, images: [], autoPost: true, pubId: r.id }, 15000);
  if (!res?.ok) throw new Error(res?.error || '擴充功能沒有回應');
}
async function pubRun(id, btn) {
  const L = pubList(), r = L.find((x) => x.id === id); if (!r) return;
  try {
    let fresh = false;
    if (!r.post1) { r.status = 'gen'; pubSave(L); pubDraw(); await pubGen(r, btn); fresh = true; }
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
  const items = L.filter((r) => r.status === 'sched' && pubWhen(r.at)).map((r) => ({ id: r.id, at: pubWhen(r.at) }));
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
const PUB_SRC = { 'cp-p': '酷澎商品', 'cp-e': '酷澎活動', shop: '蝦皮商品' };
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
    + `<button type="button" data-act="pubNow" data-id="${id}"${lock || thMobile() ? ' disabled' : ''}>立即發布</button>`
    + `<button type="button" class="ghost" data-act="pubDel" data-id="${id}"${lock && r.status !== 'posted' ? ' disabled' : ''}>移除</button>`;
}
const pubTime = (r) => `<input type="datetime-local" data-pid="${esc(r.id)}" data-f="at" value="${esc(r.at || '')}"${pubLock(r) ? ' disabled' : ''} aria-label="發布時間">`;
const pubTpl = (r) => `<select data-pid="${esc(r.id)}" data-f="tpl"${pubLock(r) ? ' disabled' : ''} aria-label="串文模板">${Object.entries(TH_TPL).map(([v, t]) => `<option value="${v}"${(r.tpl || '') === v ? ' selected' : ''}>${esc(t[0])}</option>`).join('')}</select>`;
const pubGenTxt = (r) => (!r.post1 ? '時間到才產生' : r.status !== 'posted' && pubCheck(r).length ? '<span class="err">⚠️ 檢查沒過，時間到不會發</span>' : `已產生${r.stale ? '（改過設定，建議重新產生）' : ''}`);
function pubTable(L) {
  return `<div class="tw"><table class="pub-tbl"><thead><tr><th>#</th><th>商品／活動</th><th>發布時間</th><th>串文模板</th><th>串文</th><th>狀態</th><th>操作</th></tr></thead><tbody>
    ${L.map((r, k) => `<tr class="pub-tr st-${r.status}"><td>${k + 1}</td>
      <td><b>${esc(r.name)}</b><br><span class="muted sm">${PUB_SRC[r.src] || ''}</span>${r.err && r.status !== 'posted' ? `<br><span class="err sm">${esc(r.err)}</span>` : ''}</td>
      <td>${pubTime(r)}</td><td>${pubTpl(r)}</td><td class="sm">${pubGenTxt(r)}</td><td>${pubBadge(r)}${r.status === 'posted' && pubPostedAt(r) ? `<br><span class="muted sm">${esc(pubPostedAt(r))}</span>` : ''}</td><td class="cp-tacts">${pubActs(r)}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function pubCards(L) {
  return `<div class="cards">${L.map((r, k) => `<div class="pc pub-card st-${r.status}">
    <div class="pub-top"><span class="pub-n">${k + 1}</span><div class="pub-name"><b>${esc(r.name)}</b><span class="muted sm">${PUB_SRC[r.src] || ''}</span></div>${pubBadge(r)}</div>
    <div class="pub-set"><label>發布時間${pubTime(r)}</label><label>串文模板${pubTpl(r)}</label></div>
    <p class="muted sm">${r.status === 'posted' ? `發布於 ${esc(pubPostedAt(r) || '')}` : `串文：${pubGenTxt(r)}`}</p>
    ${r.post1 ? `<p class="pub-peek">${esc(r.post1.split('\n').slice(0, 3).join(' '))}</p>` : ''}
    ${r.err && r.status !== 'posted' ? `<p class="err sm">${esc(r.err)}</p>` : ''}
    <div class="acts">${pubActs(r)}</div></div>`).join('')}</div>`;
}
function pubDraw() {
  const el = $('#pubBody'); if (!el || $('#v-publist')?.hidden) return;
  const all = pubList(), keep = { from: $('#pubFrom')?.value, gap: $('#pubGap')?.value }, view = store.get('pubView', 'table');
  const now = new Date(Date.now() + 10 * 60e3); now.setMinutes(Math.ceil(now.getMinutes() / 10) * 10, 0, 0);
  // 未發布的照時間排前面（沒設時間的最後），已發布的放最下面
  const tk = (r) => (r.status === 'posted' ? 2 : r.at ? 0 : 1);
  const L = all.slice().sort((a, c) => tk(a) - tk(c) || (tk(a) === 2 ? String(c.doneAt || c.sentAt || '').localeCompare(String(a.doneAt || a.sentAt || '')) : String(a.at || '').localeCompare(String(c.at || ''))));
  const todo = L.filter((r) => r.status !== 'posted'), nDone = L.length - todo.length;
  const nReady = todo.filter((r) => r.at && !['gen', 'sent'].includes(r.status)).length;
  el.innerHTML = `
    <div class="card pub-head">
      <div class="th-pub-head"><b>排程發布</b>${thMobile() ? '<span class="th-badge">手機不能排程</span>' : pubExt() ? '<span class="th-badge ok">擴充功能已安裝</span>' : '<span class="th-badge">尚未安裝擴充功能</span>'}</div>
      <p class="hint">時間到時，擴充功能會自動產生串文、開啟 Threads、填好兩則並按「發佈」。<b>發布時間電腦與 Chrome 要開著</b>（這個網頁可以關）；電腦關機錯過的，下次打開 Chrome 會補發。${pubExt() ? '' : '請先到「串文發布」頁照步驟安裝擴充功能。'}</p>
      ${todo.length ? `<div class="pub-fill"><label>從<input type="datetime-local" id="pubFrom" value="${esc(keep.from || pubLocal(now))}"></label>
        <label>每隔<select id="pubGap">${[[30, '30 分鐘'], [60, '1 小時'], [120, '2 小時'], [180, '3 小時'], [360, '6 小時'], [1440, '1 天']].map(([v, t]) => `<option value="${v}"${String(keep.gap || 120) === String(v) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <button type="button" class="pri" data-act="pubFill">幫還沒設時間的排上時間</button></div>
        <div class="acts"><button type="button" class="pri" data-act="pubSchedule"${thMobile() ? ' disabled' : ''}>排入排程（${nReady} 篇）</button>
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
      <label>串文模板${pubTpl(r)}</label>
      <label>補充說明（AI 依這段寫；沒寫的數字不會亂編）<textarea data-pid="${esc(r.id)}" data-f="note" rows="4"${ro}>${esc(r.note || '')}</textarea></label>
      ${r.post1 ? `<p class="muted sm">已產生（模板 ${esc(thTplName(r.tplUsed || 'A'))}）。發布時用下面這份，可以直接修改。</p>
        <label>第一則<textarea data-pid="${esc(r.id)}" data-f="post1" rows="8"${ro}>${esc(r.post1)}</textarea></label>
        <label>第二則<textarea data-pid="${esc(r.id)}" data-f="post2" rows="3"${ro}>${esc(r.post2)}</textarea></label>
        ${r.status !== 'posted' && pubCheck(r).length ? `<div class="th-warn pub-bad"><b>❌ 發文前檢查沒過（時間到不會發）</b><ul>${pubCheck(r).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : r.status !== 'posted' ? '<p class="ok sm">✅ 發文前檢查通過</p>' : ''}
        ${r.warn?.length ? `<div class="th-warn"><b>⚠️ 發文前請確認</b><ul>${r.warn.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}` : '<p class="muted sm">還沒產生串文：時間到會自動產生；想先看內容可以按「先產生串文」。</p>'}
      ${r.err && r.status !== 'posted' ? `<p class="err">${esc(r.err)}</p>` : ''}
    </div>
    <div class="btns">${ro ? '' : `<button type="button" class="pri" data-act="pubGenOne" data-id="${esc(r.id)}">${r.post1 ? '重新產生' : '先產生串文'}</button>`}<button type="button" class="ghost" data-act="closeDlg">關閉</button></div>`;
  if (!d.open) d.showModal();
}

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
    if (!pubExt()) { toast('還沒安裝擴充功能，請先到「串文發布」頁照步驟安裝'); return; }
    const L = pubList(), now = Date.now();
    const ready = L.filter((r) => r.status !== 'posted' && !['gen', 'sent'].includes(r.status) && r.at);
    if (!ready.length) { toast('請先幫每一篇設定發布時間'); return; }
    const past = ready.filter((r) => pubWhen(r.at) < now - 60e3);
    if (past.length && !confirm(`有 ${past.length} 篇的時間已經過了，排入後會馬上依序發布。確定嗎？`)) return;
    ready.forEach((r) => { r.status = 'sched'; r.err = ''; });
    pubSave(L);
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
    pubSave(L.filter((x) => x !== r)); if (r.status === 'sched') await pubSync(true); pubDraw();
  },
  pubClearDone() { pubSave(pubList().filter((r) => r.status !== 'posted')); pubDraw(); },
});

// 從其他頁回來時更新結果；擴充功能發完一篇會通知這頁
window.addEventListener('focus', () => { if (location.hash === '#publist') pubPull(); });

VIEWS.push('publist');
RENDER.publist = renderPublist;

// 擴充功能定時叫醒：?run=ID → 產生串文並送去發布
(() => {
  const q = new URLSearchParams(location.search), id = q.get('run'); if (!id) return;
  history.replaceState(null, '', location.pathname + '#publist');
  let n = 0; const go = () => { if (!pubExt() && n++ < 20) { setTimeout(go, 300); return; } route(); pubRun(id); };
  setTimeout(go, 300);
})();
if (location.hash === '#publist' && !location.search.includes('run=')) route();
