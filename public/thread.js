'use strict';
/* ========== 串文發布：分潤連結＋圖片 → 第一則貼文、要發的圖片（可多張、加重點文字）、橋接頁連結、第二則串文 ==========
 * 串文模板：A 活動／優惠券預告、B 單品真心推薦、C 收藏清單、D 結帳頁省錢、E 評價整理、F 踩雷提醒、G 品牌大促快報、H 品牌活動日預告（AI 參考全部模板自動挑，或手動指定），由 /api/ai 的 thread_post 產生；
 * AI 在第二則留 {{BRIDGE_URL}}，這裡換成連結；貼文與回覆都不放「分潤連結」之類的揭露文字（使用者要求）。
 * 每張要發的圖片由 AI 給重點標註文字與位置，這裡畫上去；文字可改、可拖曳移動、可新增刪除。
 * 第二則直接放分潤連結（不再建立橋接頁）。用到 app.js 的共用函式（$、esc、ai、items、save 等）。
 * 產生後會建立（或沿用同一個分潤連結的）商品紀錄，橋接頁存在該商品上。
 */
const TH_MAX = 4;
// 圖片編輯也給「趨勢貼文」頁共用：兩頁各自有一組圖片與目前的貼文紀錄，依目前頁面切換
const TH_CTX = { thread: { imgs: [], for: '' }, trend: { imgs: [], for: '' } };
const thCtx = () => (location.hash === '#trend' ? 'trend' : 'thread');
// imgs：[{ name, ai, br, post, hit }]：給 AI（長邊 1024）、預覽圖（1200）、要發的圖（2048）
const th = { get imgs() { return TH_CTX[thCtx()].imgs; }, set imgs(v) { TH_CTX[thCtx()].imgs = v; }, get for() { return TH_CTX[thCtx()].for; }, set for(v) { TH_CTX[thCtx()].for = v; }, drag: null };
const TOKEN = '{{BRIDGE_URL}}';

/* ---------- 擴充功能：從本站下載、安裝步驟、檢查有沒有新版 ---------- */
// 壓縮檔與 ext.json 在部署時由 scripts/build-ext.mjs 從 extension/ 產生
const EXT_ZIP = '/tomatopick-threads.zip';
let extLatest = '';
// 1.6.0 以前的版本不會告訴網站版本號，當作舊版
const extVer = () => document.documentElement.dataset.tpThreadsExtVer || (document.documentElement.dataset.tpThreadsExt === '1' ? '1.5' : '');
const extOld = () => { const a = extVer().split('.').map(Number), b = extLatest.split('.').map(Number); if (!extVer() || !extLatest) return false; for (let k = 0; k < 3; k++) if ((a[k] || 0) !== (b[k] || 0)) return (a[k] || 0) < (b[k] || 0); return false; };
const extUpdMsg = () => `🔔 擴充功能有新版 v${esc(extLatest)}（你的是 v${esc(extVer())}）：<a href="${EXT_ZIP}" download>下載新版</a>，解壓縮後覆蓋原本的資料夾，到 <code>chrome://extensions</code> 按它的重新載入 🔄，再重新整理這頁。`;
const extUpdHtml = () => `<p class="th-extupd"${extOld() ? '' : ' hidden'}>${extOld() ? extUpdMsg() : ''}</p>`;
function extUpdFill() { $$('.th-extupd').forEach((p) => { p.hidden = !extOld(); p.innerHTML = extOld() ? extUpdMsg() : ''; }); }
fetch('/ext.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { extLatest = String(j?.version || ''); extUpdFill(); }).catch(() => {});
const extSteps = () => `<ol class="th-steps">
  <li><a class="btn pri th-dl" href="${EXT_ZIP}" download>⬇️ 下載擴充功能</a></li>
  <li>在下載的 <code>tomatopick-threads.zip</code> 上按右鍵 →「解壓縮全部」，把解出來的 <code>tomatopick-threads</code> 資料夾放在固定位置（例如「文件」），之後不要刪掉或移動。</li>
  <li>Chrome 網址列輸入 <code>chrome://extensions</code>，開啟右上角的「開發人員模式」。</li>
  <li>按「載入未封裝項目」，選剛剛的 <code>tomatopick-threads</code> 資料夾。</li>
  <li>回到這頁重新整理。</li>
</ol>`;
const TH_COLORS = { red: ['#e11d48', '#ffffff', '紅底白字'], yellow: ['#facc15', '#111111', '黃底黑字'], white: ['#ffffff', '#e11d48', '白底紅字'], black: ['#111111', '#fde047', '黑底黃字'] };

function thCanvas(im, max) {
  const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, s = Math.min(1, max / Math.max(iw, ih)), cv = document.createElement('canvas');
  cv.width = Math.round(iw * s); cv.height = Math.round(ih * s);
  const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(im, 0, 0, cv.width, cv.height);
  return cv;
}
const thItem = () => items.find((x) => x.id === store.get(thCtx() === 'trend' ? 'trLast' : 'thLast', ''));
const thMall = (i) => (mallOf(i?.aff) === 'coupang' ? '酷澎' : '蝦皮');
// 使用者要求：所有貼文、回覆都不出現「分潤連結」等文字（AI 偶爾還是會寫，這裡統一去掉）
// 沒有圖片時 AI 偶爾把「補充說明沒有提到…」這種說明寫進貼文，整行去掉
const thMeta = (t, on) => (on ? String(t).split('\n').filter((x) => !/補充說明|沒有附圖|沒有提到|未提供/.test(x)).join('\n').replace(/\n{3,}/g, '\n\n').trim() : t);
const thNoAff = (t) => String(t ?? '').split('\n').filter((x) => !/^\s*(本篇|本文|此篇)?含.{0,8}分潤連結\s*$/.test(x))
  .map((x) => x.replace(/[（(]\s*(含)?分潤(連結)?\s*[)）]/g, '').replace(/#?(含)?分潤連結/g, '').replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
// 串文模板：A／C 由 AI 挑或手動指定；D／E／F 依使用者提供的範例（第一則留言由系統固定產生）
const TH_TPL = { '': ['自動', 'AI 參考全部模板，依圖片與補充說明挑最合適的'], A: ['A 活動／優惠券預告', '活動頁、優惠券截圖'],
  B: ['B 單品真心推薦', '商品頁或買家評價截圖；補充說明寫下自己的使用心得'], C: ['C 收藏清單', '含多間店或多個商品的截圖'],
  D: ['D 結帳頁省錢', '圖1 結帳頁截圖（紅框圈實付金額，個資先遮）・圖2 商品頁評分與評價數・圖3 買家評價 2 則（遮名字）'],
  E: ['E 評價整理', '圖1 商品頁評分與評價數・圖2 好評 2 則截圖・圖3 負評 1 則截圖'],
  F: ['F 踩雷提醒', '圖1 1 星評價截圖拼圖（遮名字、不露出賣場名）・圖2 推薦的同類商品評價截圖'],
  G: ['G 品牌大促快報', '品牌活動首頁、亮點商品與價格截圖（正在進行的全館折扣）'],
  H: ['H 品牌活動日預告', '品牌活動頁（有活動日期）、折扣商品、可搭的券截圖'] };
const TH_CODES = Object.keys(TH_TPL).filter(Boolean);
const thTplName = (t) => (TH_TPL[t] || TH_TPL.A)[0];
const thInline = (t) => t === 'D' || t === 'E' || t === 'F';
// 每行去掉頭尾空白，連續空行縮成一行
// 使用者不想要「・」：行首的列點符號拿掉，句中的改成「、」
const thDot = (t) => String(t ?? '').split('\n').map((x) => x.replace(/^\s*[・•·]\s*/, '').replace(/\s*[・•·]\s*/g, '、').replace(/開頭[＋+]\s*/g, '')).join('\n');   // 也拿掉 AI 偶爾照抄的模板說明字「開頭＋」
const thClean = (t) => thDot(t).split(/\r?\n/).map((x) => x.trim()).join('\n').replace(/\n{3,}/g, '\n\n');
// D／E／F 的第一則留言照使用者的範例固定產生（不交給 AI，格式才不會跑掉）
const thReplyFor = (t, kw) => t === 'D' ? `連結在這${kw ? `（也可以直接搜「${kw}」）` : ''}
👉 ${TOKEN}`
  : t === 'E' ? `商品連結 → ${TOKEN}
我自己沒用過這款，是整理評價的結果，有用過的歡迎補充`
  : `我評價翻下來較穩的是這款 → ${TOKEN}`;
const thHas = (i) => th.for === i?.id && th.imgs.length > 0;   // 這次開啟頁面時選的圖片還在記憶體裡
// 第二則：把 {{BRIDGE_URL}} 換成橋接網址（AI 漏掉就放在揭露句前），最後一行固定為揭露句
function thPost2(i) {
  const url = i.aff || '（沒有連結）';
  const lines = thNoAff(i.thread?.post2 || '').split('\n').map((x) => x.trimEnd());
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.some((x) => x.includes(TOKEN))) lines.push(TOKEN);
  // AI 偶爾在 {{BRIDGE_URL}} 後面黏上字（例如「{{BRIDGE_URL}}0」），會讓連結壞掉：連結後面一律空一格再接文字，黏著的英數字直接拿掉
  return lines.map((x) => x.replace(/\{\{BRIDGE_URL\}\}[A-Za-z0-9_\-/.]+/g, TOKEN).split(TOKEN).join(url)).join('\n');
}
// 要發的圖片（依順序）；不用的放最後
const thPics = (i) => (i.thread?.pics || []).slice().sort((a, b) => (b.use - a.use) || (a.order - b.order));

/* ---------- 畫標註文字 ---------- */
// 領券步驟：o.n＝步驟編號、o.tg＝要點的按鈕位置（框起來並標上編號），文字前面加圈號
const CIRC = ['', '①', '②', '③', '④', '⑤'];
const thTxt = (o) => (o.n ? `${CIRC[o.n] || o.n} ${o.t}` : o.t);
// 標註文字的外框位置與字級（畫圖與自動避開原本文字共用）
function thRect(x, W, H, o) {
  const [y0, x0, y1, x1] = o.box.map((v) => Math.min(1000, Math.max(0, v)) / 1000);
  const bw = Math.max(0.05, x1 - x0) * W, bh = Math.max(0.03, y1 - y0) * H, cx = (x0 + x1) / 2 * W, cy = (y0 + y1) / 2 * H;
  const sc = Math.min(4, Math.max(0.3, +o.s || 1));   // 使用者縮放倍率
  let fs = Math.min(Math.max(bh * 0.62, W * 0.058), W * 0.1) * sc;
  const font = (n) => `900 ${n}px "Noto Sans TC","Microsoft JhengHei","PingFang TC",sans-serif`;
  x.font = font(fs); let tw = x.measureText(thTxt(o)).width;
  const maxW = Math.min(W * 0.96, Math.max(bw, W * 0.45) * sc);
  if (tw + fs * 0.9 > maxW) { fs *= maxW / (tw + fs * 0.9); x.font = font(fs); tw = x.measureText(thTxt(o)).width; }
  const pad = fs * 0.45, rw = tw + pad * 2, rh = fs * 1.45;
  const rx = Math.min(Math.max(cx - rw / 2, 4), W - rw - 4), ry = Math.min(Math.max(cy - rh / 2, 4), H - rh - 4);
  return { rx, ry, rw, rh, fs };
}
function thLabel(x, W, H, o) {
  const { rx, ry, rw, rh, fs } = thRect(x, W, H, o);
  const [bg, fg] = TH_COLORS[o.c] || TH_COLORS.red;
  x.save();
  x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = fs * 0.35; x.shadowOffsetY = fs * 0.08;
  x.fillStyle = bg; x.beginPath(); x.roundRect(rx, ry, rw, rh, rh * 0.28); x.fill();
  x.shadowColor = 'transparent';
  x.lineWidth = Math.max(2, fs * 0.07); x.strokeStyle = o.c === 'white' ? '#e11d48' : '#ffffff'; x.stroke();
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(thTxt(o), rx + rw / 2, ry + rh / 2 + fs * 0.04);
  x.restore();
  return { x: rx, y: ry, w: rw, h: rh };
}
// 把第 k 張（原始上傳順序）畫到 canvas：原圖＋標註文字
// 把要點的按鈕框起來，左上角放步驟編號
function thTarget(x, W, H, o) {
  const [y0, x0, y1, x1] = o.tg.map((v) => Math.min(1000, Math.max(0, v)) / 1000), col = o.c === 'white' || o.c === 'yellow' ? '#e11d48' : (TH_COLORS[o.c] || TH_COLORS.red)[0];
  const pad = W * 0.008, rx = x0 * W - pad, ry = y0 * H - pad, rw = (x1 - x0) * W + pad * 2, rh = (y1 - y0) * H + pad * 2, lw = Math.max(3, W * 0.007);
  x.save();
  x.beginPath(); x.roundRect(rx, ry, rw, rh, Math.min(rw, rh) * 0.2);
  x.lineWidth = lw + Math.max(2, W * 0.004); x.strokeStyle = '#ffffff'; x.stroke();
  x.lineWidth = lw; x.strokeStyle = col; x.stroke();
  const r = Math.max(16, W * 0.045), cx = Math.min(Math.max(rx, r + 2), W - r - 2), cy = Math.min(Math.max(ry, r + 2), H - r - 2);
  x.shadowColor = 'rgba(0,0,0,.3)'; x.shadowBlur = r * 0.4;
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fillStyle = col; x.fill();
  x.shadowColor = 'transparent'; x.lineWidth = Math.max(2, r * 0.12); x.strokeStyle = '#fff'; x.stroke();
  x.fillStyle = '#fff'; x.font = `900 ${r * 1.25}px "Noto Sans TC","Microsoft JhengHei",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(o.n), cx, cy + r * 0.06);
  x.restore();
}
// 從步驟文字畫箭頭指到按鈕（文字離按鈕遠也看得出是哪一個）
function thArrow(x, W, H, o) {
  const r = thRect(x, W, H, o), [y0, x0, y1, x1] = o.tg.map((v) => v / 1000);
  const t = { x: x0 * W, y: y0 * H, w: (x1 - x0) * W, h: (y1 - y0) * H }, gap = W * 0.012;
  const lc = { x: r.rx + r.rw / 2, y: r.ry + r.rh / 2 }, tc = { x: t.x + t.w / 2, y: t.y + t.h / 2 };
  // 線段與矩形邊緣的交點（從中心往外）
  const edge = (c, w, h, to) => { const dx = to.x - c.x, dy = to.y - c.y, s = Math.min(Math.abs(dx) > 1e-6 ? (w / 2) / Math.abs(dx) : 1e9, Math.abs(dy) > 1e-6 ? (h / 2) / Math.abs(dy) : 1e9); return { x: c.x + dx * s, y: c.y + dy * s }; };
  const a = edge(lc, r.rw + gap * 2, r.rh + gap * 2, tc), b = edge(tc, t.w + gap * 2, t.h + gap * 2, lc);
  const len = Math.hypot(b.x - a.x, b.y - a.y); if (len < W * 0.02 || (a.x - lc.x) * (b.x - lc.x) + (a.y - lc.y) * (b.y - lc.y) < 0) return;
  const col = o.c === 'white' || o.c === 'yellow' ? '#e11d48' : (TH_COLORS[o.c] || TH_COLORS.red)[0], lw = Math.max(3, W * 0.007), hd = Math.max(10, W * 0.025), ang = Math.atan2(b.y - a.y, b.x - a.x);
  const path = () => { x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x - Math.cos(ang) * hd * 0.6, b.y - Math.sin(ang) * hd * 0.6); };
  const head = () => { x.beginPath(); x.moveTo(b.x, b.y); x.lineTo(b.x - Math.cos(ang - 0.5) * hd, b.y - Math.sin(ang - 0.5) * hd); x.lineTo(b.x - Math.cos(ang + 0.5) * hd, b.y - Math.sin(ang + 0.5) * hd); x.closePath(); };
  x.save(); x.lineCap = 'round'; x.lineJoin = 'round';
  path(); x.lineWidth = lw + 4; x.strokeStyle = '#fff'; x.stroke(); head(); x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke();
  path(); x.lineWidth = lw; x.strokeStyle = col; x.stroke(); head(); x.fillStyle = col; x.fill();
  x.restore();
}
// AI 給的圈選位置常有偏差：在附近找文字（和背景顏色差很多的像素），把框縮到剛好包住那一行字
function thSnapText(k, b) {
  const src = th.imgs[k]?.post; if (!src) return b;
  const W = src.width, H = src.height, gw = 400, gh = Math.max(1, Math.round(400 * H / W));
  const c = document.createElement('canvas'); c.width = gw; c.height = gh;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, gw, gh);
  const [y0, x0, y1, x1] = b.map((v) => v / 1000), bh = (y1 - y0) * gh, bw = (x1 - x0) * gw;
  const R = { x0: Math.max(0, Math.floor(x0 * gw - bw * 0.15)), x1: Math.min(gw - 1, Math.ceil(x1 * gw + bw * 0.15)), y0: Math.max(0, Math.floor(y0 * gh - bh * 0.6)), y1: Math.min(gh - 1, Math.ceil(y1 * gh + bh * 0.6)) };
  const w = R.x1 - R.x0 + 1, h = R.y1 - R.y0 + 1; if (w < 4 || h < 3) return b;
  const d = g.getImageData(R.x0, R.y0, w, h).data, L = (x, y) => { const i = (y * w + x) * 4; return d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; };
  // 背景＝外框一圈的中位數亮度
  const edge = []; for (let x = 0; x < w; x++) edge.push(L(x, 0), L(x, h - 1)); for (let y = 0; y < h; y++) edge.push(L(0, y), L(w - 1, y));
  edge.sort((a, z) => a - z); const bg = edge[edge.length >> 1];
  const ink = (x, y) => Math.abs(L(x, y) - bg) > 60;
  const rows = Array.from({ length: h }, (_, y) => { let n = 0; for (let x = 0; x < w; x++) if (ink(x, y)) n++; return n; });
  // 從 AI 框的中線往上下找連續有字的列（容許 1 列空隙）
  const mid = Math.round(((y0 + y1) / 2) * gh) - R.y0; let cy = -1;
  for (let dd = 0; dd < h; dd++) { if (rows[mid + dd] > 1) { cy = mid + dd; break; } if (rows[mid - dd] > 1) { cy = mid - dd; break; } }
  if (cy < 0 || Math.abs(cy - mid) > bh * 0.8) return null;   // 附近沒有字：AI 圈錯地方，不圈
  let ty = cy, by = cy; while (ty > 0 && (rows[ty - 1] > 1 || (ty > 1 && rows[ty - 2] > 1))) ty--; while (by < h - 1 && (rows[by + 1] > 1 || (by < h - 2 && rows[by + 2] > 1))) by++;
  if (by - ty + 1 > bh * 2.2 || by - ty + 1 < Math.max(3, bh * 0.35)) return b;   // 範圍太大（可能是圖片）或太扁（線條、底線），不調整   // 找到的範圍比 AI 框大太多，可能是圖片，不調整
  let lx = w, rx = -1; for (let y = ty; y <= by; y++) for (let x = 0; x < w; x++) if (ink(x, y)) { if (x < lx) lx = x; if (x > rx) rx = x; }
  if (rx < lx) return null;
  // AI 常只框到半句：沿著這一行往左右延伸，字和字之間的空隙不超過約一個字寬就算同一句
  const fy0 = R.y0 + ty, fh = by - ty + 1, fd = g.getImageData(0, fy0, gw, fh).data;
  const col = (x) => { for (let y = 0; y < fh; y++) { const i = (y * gw + x) * 4; if (Math.abs(fd[i] * 0.3 + fd[i + 1] * 0.59 + fd[i + 2] * 0.11 - bg) > 60) return true; } return false; };
  const gap = Math.max(3, fh * 1.1); let L0 = R.x0 + lx, R0 = R.x0 + rx;
  for (let x = L0 - 1, miss = 0; x >= 0 && miss <= gap; x--) { if (col(x)) { L0 = x; miss = 0; } else miss++; }
  for (let x = R0 + 1, miss = 0; x < gw && miss <= gap; x++) { if (col(x)) { R0 = x; miss = 0; } else miss++; }
  return [fy0 / gh * 1000, L0 / gw * 1000, (fy0 + fh) / gh * 1000, (R0 + 1) / gw * 1000].map((v) => Math.round(v));
}
// AI 給的按鈕位置常有偏差：在附近找顏色鮮豔的一塊（按鈕通常是彩色實心），把框對齊到它
function thSnap(k, tg) {
  const src = th.imgs[k]?.post; if (!src) return tg;
  const W = src.width, H = src.height, gw = 300, gh = Math.max(1, Math.round(300 * H / W));
  const c = document.createElement('canvas'); c.width = gw; c.height = gh;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, gw, gh);
  const d = g.getImageData(0, 0, gw, gh).data;
  const [y0, x0, y1, x1] = tg.map((v) => v / 1000), bw = (x1 - x0) * gw, bh = (y1 - y0) * gh;
  const ex = { x0: Math.max(0, Math.floor(x0 * gw - bw * 0.6)), x1: Math.min(gw - 1, Math.ceil(x1 * gw + bw * 0.6)), y0: Math.max(0, Math.floor(y0 * gh - bh * 0.8)), y1: Math.min(gh - 1, Math.ceil(y1 * gh + bh * 0.8)) };
  const vivid = (i) => { const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b); return mx > 90 && (mx - mn) / mx > 0.45; };
  const seen = new Uint8Array(gw * gh), cxp = (x0 + x1) / 2 * gw, cyp = (y0 + y1) / 2 * gh;
  let best = null;
  for (let y = ex.y0; y <= ex.y1; y++) for (let x = ex.x0; x <= ex.x1; x++) {
    const i0 = y * gw + x; if (seen[i0] || !vivid(i0)) continue;
    const q = [i0]; seen[i0] = 1; let n = 0, a = { x0: x, x1: x, y0: y, y1: y };
    while (q.length) {
      const i = q.pop(), px = i % gw, py = (i - px) / gw; n++;
      a.x0 = Math.min(a.x0, px); a.x1 = Math.max(a.x1, px); a.y0 = Math.min(a.y0, py); a.y1 = Math.max(a.y1, py);
      for (const j of [i - 1, i + 1, i - gw, i + gw]) { const jx = j % gw, jy = (j - jx) / gw; if (j < 0 || j >= gw * gh || jx < ex.x0 || jx > ex.x1 || jy < ex.y0 || jy > ex.y1 || seen[j] || !vivid(j)) continue; seen[j] = 1; q.push(j); }
    }
    const area = (a.x1 - a.x0 + 1) * (a.y1 - a.y0 + 1), fill = n / area;
    if (n < 12 || fill < 0.55 || area < bw * bh * 0.15 || area > bw * bh * 4) continue;   // 太小、太空（文字）、太大都不是按鈕
    const dist = Math.hypot((a.x0 + a.x1) / 2 - cxp, (a.y0 + a.y1) / 2 - cyp);
    if (!best || dist < best.dist) best = { dist, a };
  }
  if (!best) return tg;
  const a = best.a; return [a.y0 / gh * 1000, a.x0 / gw * 1000, (a.y1 + 1) / gh * 1000, (a.x1 + 1) / gw * 1000].map((v) => Math.round(v));
}
// 重點圈選：p.hl＝[{ box: [ymin, xmin, ymax, xmax] }]（0–1000），畫成紅色橢圓（外圈白邊，任何背景都看得清楚）
const thEll = (W, H, b) => { const [y0, x0, y1, x1] = b.map((v) => Math.min(1000, Math.max(0, v)) / 1000), w = (x1 - x0) * W, h = (y1 - y0) * H; const p = Math.max(6, W * 0.01); return { cx: (x0 + x1) / 2 * W, cy: (y0 + y1) / 2 * H, rx: w / 2 * Math.SQRT2 + p, ry: h / 2 * Math.SQRT2 + p }; };   // 橢圓要完整包住整個矩形（字的四個角）
function thCircle(x, W, H, b) {
  const e = thEll(W, H, b), lw = Math.max(4, W * 0.008);
  x.save(); x.beginPath(); x.ellipse(e.cx, e.cy, e.rx, e.ry, 0, 0, Math.PI * 2);
  x.lineWidth = lw + Math.max(3, W * 0.005); x.strokeStyle = 'rgba(255,255,255,.95)'; x.stroke();
  x.lineWidth = lw; x.strokeStyle = '#e11d48'; x.stroke(); x.restore();
  return { x: e.cx - e.rx, y: e.cy - e.ry, w: e.rx * 2, h: e.ry * 2 };
}
function thRender(cv, k, p, ui) {
  const src = th.imgs[k].post; cv.width = src.width; cv.height = src.height;
  const x = cv.getContext('2d'); x.drawImage(src, 0, 0);
  const hh = (p.hl || []).map((c) => thCircle(x, cv.width, cv.height, c.box));
  if (th.imgs[k]) th.imgs[k].hh = hh;
  // 編輯畫面：圈選右下角放縮放點
  if (ui) for (const h of hh) { h.r = 11 * ui; x.save(); x.beginPath(); x.arc(h.x + h.w, h.y + h.h, h.r, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill(); x.lineWidth = Math.max(2, h.r * 0.28); x.strokeStyle = '#e11d48'; x.stroke(); x.restore(); }
  for (const o of p.ov) if (o.tg && o.n && o.t.trim()) thArrow(x, cv.width, cv.height, o);
  for (const o of p.ov) if (o.tg && o.n) thTarget(x, cv.width, cv.height, o);
  const hit = []; for (const o of p.ov) if (o.t.trim()) hit.push(thLabel(x, cv.width, cv.height, o)); else hit.push(null);
  // 編輯畫面才畫：虛線外框＋右下角縮放點（下載的圖不會有）
  if (ui) for (const h of hit) if (h) {
    h.r = 11 * ui;
    x.save(); x.setLineDash([h.r * 0.6, h.r * 0.5]); x.lineWidth = Math.max(1.5, cv.width * 0.002); x.strokeStyle = 'rgba(15,23,42,.65)'; x.strokeRect(h.x - 3, h.y - 3, h.w + 6, h.h + 6); x.setLineDash([]);
    x.beginPath(); x.arc(h.x + h.w, h.y + h.h, h.r, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill(); x.lineWidth = Math.max(2, h.r * 0.28); x.strokeStyle = '#0f172a'; x.stroke(); x.restore();
  }
  return hit;
}
// 自動避開原本的文字：把圖縮小算「細節量」（文字、線條的邊緣多），在 AI 給的位置附近找最乾淨、又不和其他標註重疊的地方
function thAvoid(k, p) {
  const src = th.imgs[k]?.post; if (!src || !p.ov.length) return;
  const W = src.width, H = src.height, gw = 120, gh = Math.max(1, Math.round(120 * H / W));
  const c = document.createElement('canvas'); c.width = gw; c.height = gh;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, gw, gh);
  const d = g.getImageData(0, 0, gw, gh).data, L = (i) => d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  // 積分圖：任一矩形的細節量總和
  const S = new Float64Array((gw + 1) * (gh + 1));
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x, e = (x + 1 < gw ? Math.abs(L(i) - L(i + 1)) : 0) + (y + 1 < gh ? Math.abs(L(i) - L(i + gw)) : 0);
    S[(y + 1) * (gw + 1) + x + 1] = e + S[y * (gw + 1) + x + 1] + S[(y + 1) * (gw + 1) + x] - S[y * (gw + 1) + x];
  }
  const sum = (x0, y0, x1, y1) => { x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(gw, Math.ceil(x1)); y1 = Math.min(gh, Math.ceil(y1)); return x1 <= x0 || y1 <= y0 ? 0 : S[y1 * (gw + 1) + x1] - S[y0 * (gw + 1) + x1] - S[y1 * (gw + 1) + x0] + S[y0 * (gw + 1) + x0]; };
  const mx = document.createElement('canvas').getContext('2d'), placed = [], f = gw / W;
  // 要點的按鈕不能被文字蓋住
  for (const o of p.ov) if (o.tg) { const [y0, x0, y1, x1] = o.tg.map((v) => v / 1000); placed.push({ x: x0 * gw - 2, y: y0 * gh - 2, w: (x1 - x0) * gw + 4, h: (y1 - y0) * gh + 4 }); }
  // 圈起來的重點也不能被文字蓋住
  for (const c of p.hl || []) { const e = thEll(gw, gh, c.box); placed.push({ x: e.cx - e.rx - 1, y: e.cy - e.ry - 1, w: e.rx * 2 + 2, h: e.ry * 2 + 2 }); }
  for (const o of p.ov) {
    const r = thRect(mx, W, H, o), m = r.rh * 0.3;   // 外框再留一點邊，避免貼著原本的字
    const rw = (r.rw + m * 2) * f, rh = (r.rh + m * 2) * f, ax = (r.rx - m) * f, ay = (r.ry - m) * f;
    let best = null; const R = o.tg ? 0.2 : 0.35, wd = o.tg ? 45 : 25;   // 步驟文字要靠近它指的按鈕
    for (let dy = -R; dy <= R + 1e-4; dy += 0.02) for (let dx = -R; dx <= R + 1e-4; dx += 0.02) {
      const x0 = ax + dx * gw, y0 = ay + dy * gh; if (x0 < 0 || y0 < 0 || x0 + rw > gw || y0 + rh > gh) continue;
      const busy = sum(x0, y0, x0 + rw, y0 + rh) / (rw * rh);
      const lap = placed.some((q) => x0 < q.x + q.w && x0 + rw > q.x && y0 < q.y + q.h && y0 + rh > q.y) ? 1e6 : 0;
      const cost = busy * 4 + lap + Math.hypot(dx, dy) * wd;   // 越乾淨越好，但不要離 AI 給的位置太遠
      if (!best || cost < best.cost) best = { cost, dx, dy, x: x0, y: y0 };
    }
    if (!best) continue;
    const ddy = Math.round(best.dy * 1000), ddx = Math.round(best.dx * 1000);
    o.box = [o.box[0] + ddy, o.box[1] + ddx, o.box[2] + ddy, o.box[3] + ddx];
    placed.push({ x: best.x, y: best.y, w: rw, h: rh });
  }
}
function thDraw(k) {
  const i = thItem(), p = i?.thread?.pics?.find((q) => q.k === k), cv = $(`#thCv${k}`); if (!p || !cv || !th.imgs[k]) return;
  th.imgs[k].hit = thRender(cv, k, p, Math.max(1, th.imgs[k].post.width / (cv.clientWidth || th.imgs[k].post.width)));
}

/* ---------- 畫面 ---------- */
function renderThread() {
  const el = $('#thBody'); if (!el) return;
  const tp = $('#trPics'); if (tp) tp.innerHTML = '';   // 趨勢貼文頁的圖片編輯區先清掉，避免畫布重複
  const keep = { url: $('#thUrl')?.value ?? '', note: $('#thNote')?.value ?? '' };
  el.innerHTML = `<div class="card th-form">
    <label>分潤連結（蝦皮或酷澎）<input id="thUrl" type="url" maxlength="2000" placeholder="https://s.shopee.tw/… 或 https://link.coupang.com/…" value="${esc(keep.url)}"></label>
    <p class="err" id="thUrlErr" hidden></p>
    <div class="th-up">
      <label class="btn">${th.imgs.length ? '重新選擇圖片' : '選擇圖片'}<input class="vh" type="file" id="thPhoto" accept="image/*" multiple></label>
      <span class="muted">選填：優惠活動頁、優惠券或商品頁截圖，最多 ${TH_MAX} 張（可一次選多張）；不放圖片就照「補充說明」寫</span>
    </div>
    <p class="err" id="thPhotoErr" hidden></p>
    ${th.imgs.length ? `<div class="th-thumbs">${th.imgs.map((m, k) => `<figure><img data-k="${k}" alt="圖片 ${k + 1}"><figcaption>圖 ${k + 1}</figcaption></figure>`).join('')}</div>` : ''}
    <label>串文模板<select id="thTpl">${Object.entries(TH_TPL).map(([k, v]) => `<option value="${k}"${store.get('thTpl', '') === k ? ' selected' : ''}>${esc(v[0])}</option>`).join('')}</select></label>
    <p class="hint" id="thTplHint">建議圖片：${esc(TH_TPL[store.get('thTpl', '')]?.[1] || TH_TPL[''][1])}</p>
    <label>補充說明（選填，例如活動名稱；數字與期限仍以圖片為準）<input id="thNote" maxlength="300" value="${esc(keep.note)}"></label>
    <div class="acts"><button type="button" class="pri" id="thGoBtn" data-act="thGo">產生串文</button></div>
  </div>
  <div id="thOut">${thOutHtml()}</div>`;
  $$('#thBody .th-thumbs img[data-k]').forEach((im) => { im.src = th.imgs[+im.dataset.k].ai.toDataURL('image/jpeg', 0.7); });
  thFill();
}
function thPicsHtml(i) {
  if (!i.thread?.pics?.length) return `<p class="muted">這則沒有圖片。</p>`;
  if (!thHas(i)) return `<p class="muted">重新整理後原圖已不在這個頁面；要重新加文字或下載，請重新選擇圖片再產生一次。</p>`;
  const pics = thPics(i); let n = 0;
  return `<p class="hint">可直接改文字、換顏色；在圖上按住文字可拖曳移動，按住文字右下角的白點拖曳可放大縮小（也可按 A－／A＋）。紅圈是 AI 圈的重點，一樣可以拖曳移動、拉白點縮放，或按「＋圈重點」自己加。白點與虛線只在這裡顯示，下載的圖不會有。${thMobile() ? '手機按「下載」會開啟分享選單，點「儲存影像」就直接存進相簿。' : ''}</p><div class="th-pics">${pics.map((p) => {
    const no = p.use ? ++n : 0;
    return `<div class="th-pic${p.use ? '' : ' off'}">
      <label class="th-use"><input type="checkbox" data-thuse="${p.k}"${p.use ? ' checked' : ''}> ${p.use ? `第 ${no} 張` : '不發這張'}<span class="muted">（圖 ${p.k + 1}）</span></label>
      ${p.reason && !p.use ? `<p class="muted sm">${esc(p.reason)}</p>` : ''}${p.use && p.failed && !p.ov.length ? '<p class="muted sm">這張自動加字失敗，可按「＋加文字」自己加。</p>' : ''}
      <canvas class="th-cv" id="thCv${p.k}" data-k="${p.k}"></canvas>
      <div class="th-ovs">${p.ov.map((o, j) => `<div class="th-ov">${o.n ? `<span class="th-stepn" title="領券步驟">步驟${CIRC[o.n] || o.n}</span>` : ''}<input data-thov="${p.k}:${j}" maxlength="20" value="${esc(o.t)}" aria-label="標註文字"><select data-thc="${p.k}:${j}" aria-label="顏色">${Object.entries(TH_COLORS).map(([c, v]) => `<option value="${c}"${o.c === c ? ' selected' : ''}>${v[2]}</option>`).join('')}</select><button type="button" class="th-sz" data-act="thOvSz" data-k="${p.k}" data-j="${j}" data-d="0.87" aria-label="縮小文字" title="縮小">A－</button><button type="button" class="th-sz" data-act="thOvSz" data-k="${p.k}" data-j="${j}" data-d="1.15" aria-label="放大文字" title="放大">A＋</button><button type="button" data-act="thOvDel" data-k="${p.k}" data-j="${j}" aria-label="刪除這段文字">✕</button></div>`).join('')}</div>
      ${(p.hl || []).length ? `<div class="th-ovs">${p.hl.map((c, j) => `<div class="th-ov th-hl"><span class="th-stepn" title="重點圈選">⭕ 圈選 ${j + 1}</span><span class="muted sm">${esc(c.why || '在圖上拖曳移動、拉白點縮放')}</span><button type="button" data-act="thHlDel" data-k="${p.k}" data-j="${j}" aria-label="刪除這個圈選">✕</button></div>`).join('')}</div>` : ''}
      <div class="acts"><button type="button" data-act="thOvAdd" data-k="${p.k}">＋加文字</button><button type="button" data-act="thHlAdd" data-k="${p.k}">＋圈重點</button><button type="button" data-act="thDlOne" data-k="${p.k}">下載這張</button></div>
    </div>`;
  }).join('')}</div>
  <div class="acts"><button type="button" class="pri" data-act="thDlAll">下載全部要發的圖片（${n} 張）</button></div>`;
}
function thOutHtml() {
  const i = thItem(), t = i?.thread; if (!t?.post1) return '';
  const list = (a) => a.map((x) => `<li>${esc(x)}</li>`).join('');
  return `<div class="card th-out">
    <h2>產生結果：${esc(i.name)} <span class="th-tpl">模板 ${esc(thTplName(t.template))}</span></h2>
    ${t.warnings?.length ? `<div class="th-warn"><b>⚠️ 發文前請確認</b><ul>${list(t.warnings)}</ul></div>` : ''}
    <h3>① 第一則貼文（不放連結）</h3>
    <textarea id="thPost" rows="10"></textarea>
    <div class="acts"><button type="button" data-act="thCopy" data-t="thPost">複製第一則</button></div>
    <h3>② 要發的圖片</h3>
    ${thPicsHtml(i)}
    <h3>③ 分潤連結</h3>
    <p class="th-url">${esc(String(i.aff || '').replace(/^https?:\/\//, ''))}</p>
    <div class="acts"><button type="button" data-act="thCopyUrl">複製分潤連結</button></div>
    <h3>④ ${thInline(t.template) ? '第一則留言（自己回覆在主文底下，放連結）' : '第二則串文（說明＋連結）'}</h3>
    <textarea id="thReply" rows="7"></textarea>
    <div class="acts"><button type="button" data-act="thCopy" data-t="thReply">複製第二則</button></div>
    ${t.topic ? `<h3>主題標籤</h3><p class="th-tags"><span>${esc(t.topic)}</span></p><div class="acts"><button type="button" data-act="thCopyTopic">複製主題標籤</button></div><p class="hint">Threads 發文時在「新增主題」選這個主題（一則只能選 1 個）。</p>` : ''}
    ${t.shots?.length ? `<details class="th-facts" open><summary>這個模板建議的圖片</summary><ul>${t.shots.map((x) => `<li>${esc(x.want)}：${x.index == null ? '<b>還沒有，建議補上</b>' : `圖 ${x.index + 1}`}</li>`).join('')}</ul></details>` : ''}
    ${t.tags?.length ? `<h3>Hashtag（${t.tags.length} 個）</h3>
    <p class="th-tags">${t.tags.map((x) => `<span>${esc(x)}</span>`).join(' ')}</p>
    <div class="acts"><button type="button" data-act="thCopyTags">複製全部 Hashtag</button></div>
    <p class="hint">Threads 一則貼文只能有 1 個主題標籤，可挑一個放進貼文；全部 5 個可用在 Instagram、Facebook 等平台。</p>` : ''}
    ${t.facts?.length ? `<details class="th-facts"><summary>AI 從圖片讀到、文案用到的數字與日期</summary><ul>${list(t.facts)}</ul></details>` : ''}
    <p class="hint">發文順序：第一則只放文字；在同一個編輯頁按「新增到串文」加第二則（文字＋依順序貼上圖片），兩則一起發佈。</p>
    ${thPubBlock(i, t, 'thread')}
    <div class="acts"><button type="button" data-act="thNew">做下一則</button></div>
  </div>`;
}
// 「自動發布到 Threads」區塊（串文發布、趨勢貼文共用）
// 電腦（有擴充功能）：直接開 Threads 填好並發佈；手機：交給發文電腦（放進發布清單、同步過去，由發文電腦發）
function thPubBlock(i, t, ctx) {
  const mob = thMobile(), ext = document.documentElement.dataset.tpThreadsExt === '1', tr = ctx === 'trend';
  const hasPic = thHas(i) && thPics(i).some((q) => q.use), h = typeof pubHost === 'function' ? pubHost() : null;
  const flow = `<li>填第一則</li><li>新增到串文</li><li>填第二則${hasPic ? '＋圖片' : ''}</li><li>發佈</li>`;
  return `<div class="th-pub" data-pubctx="${ctx}">
      <div class="th-pub-head">
        <h3>🚀 自動發布到 Threads</h3>
        ${mob ? `<span class="th-badge${h ? ' ok' : ''}">${h ? `由「${esc(h.name)}」發布` : '還沒有發文電腦'}</span>` : ext ? `<span class="th-badge ok">擴充功能已安裝${extVer() ? ` v${esc(extVer())}` : ''}</span>` : '<span class="th-badge">尚未安裝擴充功能</span>'}
      </div>
      ${mob ? '' : extUpdHtml()}
      <ol class="th-flow">${flow}</ol>
      ${mob ? `<p class="hint">手機會把這則（文字、${hasPic ? '圈好重點的圖片、' : ''}連結）交給發文電腦，${h ? `由「${esc(h.name)}」` : '由發文電腦'}自動發到 Threads；發文電腦的 Chrome 與 Tomatopick 網頁要開著。結果可以在「發布清單」看。</p>
      ${h ? '' : '<p class="err sm">還沒有發文電腦：請在要負責發文的電腦（裝好擴充功能）打開「發布清單」按「設為發文電腦」。</p>'}
      <div class="th-pub-go th-hand">
        <label>發布時間<input type="datetime-local" data-handat aria-label="發布時間"><small class="muted">不選就是馬上發</small></label>
        <button type="button" class="pri" data-act="thHandoff"${h ? '' : ' disabled'}>交給發文電腦發布</button>
      </div>` : `<div class="th-pub-go">
        <label class="th-auto"><input type="checkbox" data-autopost${store.get('thAutoPost', true) ? ' checked' : ''}><span>填好後自動按「發佈」<small>倒數 5 秒，按 Threads 右上角提示可取消</small></span></label>
        <button type="button" class="pri" data-act="thPublish">自動發布到 Threads</button>
      </div>
      <details class="th-extneed" data-extneed${ext ? ' hidden' : ''}>
        <summary>怎麼安裝擴充功能（只要一次）</summary>
        ${extSteps()}
        ${tr ? '' : `<p class="hint">還沒裝好前，可以先用「剪貼簿接力」：每次切回這個分頁會自動複製下一項，你在 Threads 貼上即可。</p>
        <div class="acts"><button type="button" data-act="thRelayStart">改用剪貼簿接力</button></div>`}
      </details>`}
      ${tr ? '' : `<div class="th-relay" id="thRelay" hidden>
        <p class="th-relay-now" id="thRelayNow"></p>
        <ol class="th-steps" id="thRelayList"></ol>
        <div class="acts"><button type="button" data-act="thRelayPrev">← 上一項</button><button type="button" data-act="thRelayAgain">重新複製這一項</button><button type="button" data-act="thRelayNext">下一項 →</button></div>
        <p class="hint">要貼的位置：第一則文字貼在第一則；在第一則下方按「新增到串文」加第二則，圖片和第二則文字都貼在第二則。${t.topic ? `主題選「${esc(t.topic)}」。` : ''}Threads 要求登入的話，登入後回來再按一次「自動發布到 Threads」。</p>
      </div>`}
    </div>`;
}
// 這一頁要發的內容：兩則文字、要發的圖片（已畫上標註）、連結；圖片都放第二則
function thPubData() {
  const ctx = thCtx(), i = thItem(), tr = ctx === 'trend', V = $(`#v-${ctx}`);
  const nos = tr ? trNoSrc : (x) => x;
  const post1 = thDot(nos(thNoAff(((tr ? $('#trPost1', V) : $('#thPost', V))?.value || i?.thread?.post1 || '').trim())));
  const post2 = thDot(nos(((tr ? $('#trPost2', V) : $('#thReply', V))?.value || '').trim()));
  const used = thHas(i) ? thPics(i).filter((q) => q.use) : [];
  const images = used.map((p) => { const cv = document.createElement('canvas'); thRender(cv, p.k, p); return cv.toDataURL('image/jpeg', 0.92); });
  const url = tr ? (i?.trend?.picks?.[0]?.link || '') : (i?.aff || '');
  return { ctx, i, V, post1, post2, images, imgAt: 2, url, lost: !used.length && !!i?.thread?.pics?.length };
}
// 剪貼簿接力：一次只能放一樣東西（瀏覽器限制），所以依序放，切回分頁時自動換下一項
function thClipImg(k) {
  const p = thItem()?.thread?.pics?.find((q) => q.k === k); if (!p || !th.imgs[k]) return Promise.reject(new Error('img'));
  const cv = document.createElement('canvas'); thRender(cv, k, p);
  const png = new Promise((ok, no) => cv.toBlob((x) => (x ? ok(x) : no(new Error('blob'))), 'image/png'));
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return Promise.reject(new Error('nosupport'));
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);   // 直接交 Promise，Safari 才認得是點擊觸發
}
function thRelayCopy() {
  const r = th.relay; if (!r) return; const it = r.list[r.n];
  const job = it.k !== undefined ? thClipImg(it.k) : navigator.clipboard.writeText(it.text());
  const key = thMobile() ? '，長按 →「貼上」' : '按 Ctrl＋V ';
  const draw = (ok) => {
    const box = $('#thRelay'); if (!box) return; box.hidden = false;
    $('#thRelayList').innerHTML = r.list.map((x, j) => `<li class="${j < r.n ? 'done' : j === r.n ? 'now' : ''}">${j < r.n ? '✓ ' : j === r.n ? '👉 ' : ''}${esc(x.label)} → 貼到${esc(x.to)}</li>`).join('');
    const nx = r.list[r.n + 1];
    $('#thRelayNow').textContent = ok
      ? `已複製「${it.label}」，到 Threads 的${it.to}${key}貼上。${nx ? `貼好後切回這個分頁，會自動複製「${nx.label}」。` : '這是最後一項，貼好後檢查兩則，由你按「發佈」。'}`
      : `「${it.label}」沒有自動複製成功（瀏覽器不允許），請按「重新複製這一項」。${it.k !== undefined ? '還是不行的話，改用上面的「下載全部要發的圖片」。' : ''}`;
  };
  Promise.resolve(job).then(() => draw(true), () => draw(false));
}
function thRelayBack() {
  const r = th.relay; if (!r || !r.away || document.visibilityState !== 'visible' || !document.hasFocus()) return;
  r.away = false; if (thItem()?.id !== r.id || !$('#thRelay')) return;
  if (r.n < r.list.length - 1) { r.n++; thRelayCopy(); }
}
window.addEventListener('blur', () => { if (th.relay) th.relay.away = true; });
document.addEventListener('visibilitychange', () => { if (!th.relay) return; if (document.visibilityState === 'hidden') th.relay.away = true; else setTimeout(thRelayBack, 150); });
window.addEventListener('focus', () => setTimeout(thRelayBack, 150));
// 文字與圖片用 JS 填入（避免把長文字塞進 HTML 屬性；CSP 也不允許行內樣式）
function thFill() {
  const i = thItem(); if (!i?.thread?.post1) return;
  const p = $('#thPost'); if (p) p.value = thNoAff(i.thread.post1);
  const r = $('#thReply'); if (r) r.value = thPost2(i);
  if (thHas(i)) (i.thread.pics || []).forEach((q) => thDraw(q.k));
}
const thRedrawOut = () => { if (thCtx() === 'trend') return trRedrawPics(); const y = window.scrollY; $('#thOut').innerHTML = thOutHtml(); thFill(); window.scrollTo(0, y); };

function thLoad(files) {
  const e = $(thCtx() === 'trend' ? '#trPhotoErr' : '#thPhotoErr'), bad = (m) => { e.textContent = m; e.hidden = false; };
  const list = [...(files || [])].filter((f) => /^image\//.test(f.type));
  if (!list.length) return bad('請選擇圖片檔');
  if (list.some((f) => f.size > 20e6)) return bad('有圖片太大（每張上限 20MB）');
  Promise.all(list.slice(0, TH_MAX).map((f) => new Promise((ok, no) => {
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => { ok({ name: f.name, ai: thCanvas(im, 1024), br: thCanvas(im, 1200), post: thCanvas(im, 2048) }); URL.revokeObjectURL(url); };
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error(f.name)); };
    im.src = url;
  }))).then((arr) => {
    th.imgs = arr; th.for = ''; if (thCtx() === 'trend') trRender(); else renderThread();
    if (list.length > TH_MAX) toast(`最多 ${TH_MAX} 張，只用前 ${TH_MAX} 張`);
  }).catch((er) => bad(`「${er.message}」讀不出來，請換一張（建議 JPG／PNG）`));
}
// Hashtag：補上 #、去掉空白與重複，最多 5 個
const thTags = (a) => [...new Set((Array.isArray(a) ? a : []).map((x) => String(x ?? '').replace(/\s+/g, '').replace(/^#*/, '#')).filter((x) => x.length > 1 && x.length <= 30))].slice(0, 5);
// AI 回傳的 images → 每張圖的設定（每張上傳的圖都會有一筆）
function thPicsFrom(o, n) {
  const src = Array.isArray(o.images) ? o.images : [], num = (v) => (Number.isFinite(+v) ? +v : NaN);
  return Array.from({ length: n }, (_, k) => {
    const g = src.find((x) => num(x?.index) === k) || {}, m = o._marks?.[k];
    const ov = (Array.isArray(m?.overlays) ? m.overlays : []).slice(0, 4).map((v) => {
      const box = Array.isArray(v?.box) && v.box.length === 4 && v.box.every((z) => Number.isFinite(+z)) ? v.box.map(Number) : [60, 100, 160, 900];
      return { t: String(v?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 20), box, c: TH_COLORS[v?.color] ? v.color : 'red' };
    }).filter((v) => v.t);
    // 領券步驟：文字預設放在按鈕旁邊（右側放不下就放左側），之後再自動避開原本的文字
    const okBox = (b) => Array.isArray(b) && b.length === 4 && b.every((z) => Number.isFinite(+z)) && +b[2] > +b[0] && +b[3] > +b[1];
    (Array.isArray(m?.steps) ? m.steps : []).filter((v) => okBox(v?.target) && String(v?.text ?? '').trim()).slice(0, 3).forEach((v, j) => {
      const tg = v.target.map(Number), cy = (tg[0] + tg[2]) / 2, right = tg[3] < 620;
      const box = right ? [cy - 45, tg[3] + 30, cy + 45, Math.min(1000, tg[3] + 380)] : [cy - 45, Math.max(0, tg[1] - 380), cy + 45, tg[1] - 30];
      ov.push({ t: String(v.text).replace(/\s+/g, ' ').trim().slice(0, 12), box, c: 'red', n: Number.isInteger(+v.n) && +v.n > 0 && +v.n < 6 ? +v.n : j + 1, tg });
    });
    // 重點圈選：最多 2 個，太大（幾乎整張圖）的不要
    const hl = (Array.isArray(m?.circles) ? m.circles : []).filter((v) => okBox(v?.target)).map((v) => ({ box: v.target.map((z) => Math.round(Math.min(1000, Math.max(0, +z)))), why: String(v?.why ?? '').trim().slice(0, 12) }))
      .filter((c) => (c.box[2] - c.box[0]) * (c.box[3] - c.box[1]) < 350000).slice(0, 2);
    return { k, use: g.use !== false, order: Number.isFinite(num(g.order)) ? num(g.order) : 99 + k, reason: String(g.reason ?? '').trim().slice(0, 120), ov, hl, failed: !!m?.failed };
  });
}
// 標註位置校正：步驟框對齊按鈕、文字避開原本的字
function thPrep(pics) {
  pics.forEach((p) => {
    for (const o of p.ov) if (o.tg) { try { const t = thSnap(p.k, o.tg), dy = (t[0] + t[2] - o.tg[0] - o.tg[2]) / 2, dx = (t[1] + t[3] - o.tg[1] - o.tg[3]) / 2; o.tg = t; o.box = o.box.map((v, z) => Math.round(v + (z % 2 ? dx : dy))); } catch { /* 用 AI 給的位置 */ } }
    if (p.hl) p.hl = p.hl.filter((c) => { try { const t = thSnapText(p.k, c.box); if (!t) return false; c.box = t; } catch { /* 用 AI 給的位置 */ } return true; });
    try { thAvoid(p.k, p); } catch { /* 找不到更好位置就用 AI 給的 */ }
  });
}
// 手機：用系統分享選單直接「儲存影像」到相簿（不跳出下載／存檔對話框，可一次存多張）
const thMobile = () => matchMedia('(pointer: coarse)').matches;
// 同步產生圖片檔（不能等非同步，iPhone 要在點擊當下呼叫分享，否則會被擋）
function thFile(k) {
  const i = thItem(), p = i?.thread?.pics?.find((q) => q.k === k); if (!p) return null;
  const cv = document.createElement('canvas'); thRender(cv, k, p);
  const bin = atob(cv.toDataURL('image/jpeg', 0.92).split(',')[1]), u = new Uint8Array(bin.length);
  for (let j = 0; j < bin.length; j++) u[j] = bin.charCodeAt(j);
  const no = thPics(i).filter((q) => q.use).indexOf(p) + 1;
  const f = new File([u], `${slugify(i.thread.title || i.name || 'post') || 'post'}-${no || k + 1}.jpg`, { type: 'image/jpeg' }); f._u = u; return f;
}
function thDlBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
// 不壓縮的 ZIP（JPG 本身已壓縮），同步產生
const TH_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function thZip(ents) {
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  for (const { name, data } of ents) {
    let c = 0xFFFFFFFF; for (let j = 0; j < data.length; j++) c = TH_CRC[(c ^ data[j]) & 255] ^ (c >>> 8); c = (c ^ 0xFFFFFFFF) >>> 0;
    const nm = enc.encode(name), h = new DataView(new ArrayBuffer(30)), d = new DataView(new ArrayBuffer(46));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, 0, 2], [12, 0x21, 2], [14, c, 4], [18, data.length, 4], [22, data.length, 4], [26, nm.length, 2], [28, 0, 2]].forEach(([o, v, z]) => z === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, 0, 2], [14, 0x21, 2], [16, c, 4], [20, data.length, 4], [24, data.length, 4], [28, nm.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, z]) => z === 4 ? d.setUint32(o, v, true) : d.setUint16(o, v, true));
    parts.push(h, nm, data); cen.push(d, nm); off += 30 + nm.length + data.length;
  }
  const size = cen.reduce((n, x) => n + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, ents.length, 2], [10, ents.length, 2], [12, size, 4], [16, off, 4]].forEach(([o, v, z]) => z === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  return new Blob([...parts, ...cen, e], { type: 'application/zip' });
}
function thDlZip(files) {
  // 直接用 thFile 留下的位元組打包（同步，才不會失去點擊當下的下載許可）
  const z = thZip(files.map((f) => ({ name: f.name, data: f._u })));
  thDlBlob(z, files[0].name.replace(/-\d+\.jpg$/, '') + '.zip');
}
// 回傳 true＝已用分享選單處理（含使用者自己取消）；false＝不支援，改用一般下載
async function thShare(files) {
  if (!thMobile() || !files.length || !navigator.canShare?.({ files })) return false;
  try { await navigator.share({ files }); return true; } catch (e) { return e.name === 'AbortError'; }
}

Object.assign(ACT, {
  async thGo(b) {
    const url = $('#thUrl').value.trim(), note = $('#thNote').value.trim(), tpl = $('#thTpl')?.value || '';
    const eu = $('#thUrlErr'), ep = $('#thPhotoErr');
    const errU = !url ? '請輸入分潤連結' : !okDest(url) ? '只支援蝦皮或酷澎的分潤連結（shopee／shp.ee／coupang）' : '';
    // 圖片選填；沒有圖片時要靠補充說明寫
    const errP = !th.imgs.length && !note ? '沒有圖片時，請在「補充說明」寫要推的商品或活動（例如名稱、優惠內容、期限）' : '';
    eu.textContent = errU; eu.hidden = !errU; ep.textContent = errP; ep.hidden = !errP;
    if (errU) { $('#thUrl').focus(); return; } if (errP) { $('#thNote')?.focus(); return; }
    const out = $('#thOut'); loading(out);
    let o;
    try {
      // 分潤連結不送給 AI：只送圖片、選填補充說明與平台名稱
      const images = th.imgs.map((m) => ({ mime: 'image/jpeg', data: m.ai.toDataURL('image/jpeg', 0.8).split(',')[1] }));
      // 貼文與每張圖的重點標註文字同時產生（分開呼叫，每次都不會超過伺服器時間上限）；標註失敗不影響貼文
      const mark = (im) => ai('thread_marks', { images: [im] }).then((r) => { const v = r.json || looseJSON(r.text); if (!v) throw new Error('bad'); return v; });
      const marks = images.map((im) => mark(im).catch(() => mark(im)).catch(() => ({ failed: true })));   // 失敗重試一次
      // 取出兩則貼文：容許備用模型把文字直接放在 post1／post2、或用其他常見欄位名稱
      const norm = (v) => { if (!v || typeof v !== 'object') return null; const t = (x) => (typeof x === 'string' ? x : typeof x?.text === 'string' ? x.text : typeof x?.content === 'string' ? x.content : '');
        const p1 = t(v.post1) || t(v.post_1) || t(v.first) || t(Array.isArray(v.posts) ? v.posts[0] : ''), p2 = t(v.post2) || t(v.post_2) || t(v.second) || t(Array.isArray(v.posts) ? v.posts[1] : '');
        return p1.trim() && (p2.trim() || thInline(tpl || v.template)) ? { ...v, post1: { text: p1 }, post2: { text: p2 } } : null; };
      // 格式不對或逾時（504）就自動再產生一次（AI 忙碌時會改用較弱的備用模型，偶爾格式不完整）
      const post = async (retry = true) => {
        try { const r = await ai('thread_post', { note, mall: mallOf(url), images, tpl }, b), v = norm(r.json || looseJSON(r.text)); if (v) return v; if (!retry) return null; }
        catch (e) { if (e.status !== 504 || !retry) throw e; }
        out.innerHTML = '<div class="card loading">AI 回應不完整，自動重新產生中…</div>'; return post(false);
      };
      // AI 偶爾卡住逾時（504）：自動再試一次
      const [v, ...mk] = await Promise.all([post(), ...marks]);
      o = v; if (!o) throw new Error('AI 目前比較忙，回傳的格式不完整（已自動重試一次），請稍等一下再按「產生串文」');
      o._marks = mk;
    } catch (e) { showErr(out, e); return; }
    const str = (v, n) => String(v ?? '').trim().slice(0, n), arr = (a) => (Array.isArray(a) ? a : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 12);
    const pics = thPicsFrom(o, th.imgs.length);
    if (pics.length && !pics.some((p) => p.use)) pics[0].use = true;
    const ck = !pics.length ? null : Number.isInteger(o.cover?.index) && o.cover.index >= 0 && o.cover.index < th.imgs.length ? o.cover.index : (pics.slice().sort((a, c) => (c.use - a.use) || (a.order - c.order))[0].k);
    const title = str(o.cover?.title, 24).replace(/[\s。，、！？!?,.]+$/g, ''), subtitle = str(o.cover?.subtitle, 40);
    const name = title || note.slice(0, 40) || '串文發布';
    // 同一個分潤連結沿用清單裡的同一筆，否則新增一筆手動商品
    const now = new Date().toISOString();
    let i = items.find((x) => x.aff === url && !isShop(x));
    if (!i) { i = { id: 'man_' + uid(), manual: true, name, price: 0, category: '未分類', aff: url, shop: '', platform: 'threads', status: 'todo', queuedAt: now, createdAt: now, note: '' }; items.push(i); }
    const tp = tpl || (TH_CODES.includes(o.template) ? o.template : 'A');
    const shots = thInline(tp) ? (Array.isArray(o.shots) ? o.shots : []).slice(0, 6).map((x) => ({ want: str(x?.want, 60), index: Number.isInteger(x?.index) && x.index >= 0 && x.index < th.imgs.length ? x.index : null })).filter((x) => x.want) : [];
    i.thread = { template: tp, topic: thInline(tp) ? str(o.topic, 12).replace(/^#/, '') : '', shots, post1: thMeta(thClean(str(o.post1.text, 1500)), !th.imgs.length), post2: thInline(tp) ? thReplyFor(tp, str(o.kw, 20).replace(/[「」"]/g, '')) : thClean(str(o.post2.text, 800)), title, subtitle, cover: ck, pics, facts: arr(o.facts_used), tags: thTags(o.hashtags), warnings: arr(o.warnings), at: now };
    thPrep(pics);
    setStatus(i, 'copy'); i.aiAt = now;
    store.set('thLast', i.id); th.for = i.id; save.i();
    toast('串文與圖片都產生好了');
    thRedrawOut();
  },
  thCopy(b) { copy($(`#${b.dataset.t}`)?.value.trim(), b); },
  thCopyTopic(b) { const t = thItem()?.thread?.topic; if (t) copy(t, b); },
  // 自動發布：開啟 Threads 發文框，並用「剪貼簿接力」依序複製第一則 → 圖片 → 第二則文字（每次切回這個分頁自動換下一項）
  thPublish(b) {
    const d = thPubData();
    if (!d.post1) { toast('第一則是空的'); return; }
    if (document.documentElement.dataset.tpThreadsExt !== '1') { const n = $('[data-extneed]', d.V); if (n) { n.hidden = false; n.open = true; n.scrollIntoView({ block: 'nearest' }); } toast('還沒安裝擴充功能，請照下面的步驟裝一次'); return; }
    if (d.lost) toast('重新整理後原圖已不在，這次不會放圖片');
    const autoPost = !!$('[data-autopost]', d.V)?.checked; store.set('thAutoPost', autoPost);
    const on = (e) => {
      if (e.source !== window || e.data?.source !== 'tp-ext' || e.data.type !== 'ack') return;
      window.removeEventListener('message', on); clearTimeout(tm); b.disabled = false;
      toast(e.data.ok ? (autoPost ? '已開啟 Threads，填好後會倒數 5 秒自動發佈' : '已開啟 Threads，正在自動填寫；填好後請檢查並按「發佈」') : `擴充功能沒有回應：${e.data.error || '請重新整理後再試'}`);
    };
    const tm = setTimeout(() => { window.removeEventListener('message', on); b.disabled = false; toast('擴充功能沒有回應，請到 chrome://extensions 重新載入它，再重新整理這頁'); }, 8000);
    window.addEventListener('message', on); b.disabled = true;
    window.postMessage({ source: 'tomatopick', type: 'threads-post', post1: d.post1, post2: d.post2, images: d.images, imgAt: d.imgAt, autoPost }, location.origin);
  },
  // 手機：交給發文電腦（放進發布清單並同步，發文電腦接手發布）
  async thHandoff(b) {
    const d = thPubData(), h = pubHost();
    if (!d.post1) { toast('第一則是空的'); return; }
    if (!h) { toast('還沒有發文電腦：請在電腦上打開「發布清單」按「設為發文電腦」'); return; }
    if (d.lost) toast('重新整理後原圖已不在，這次不會放圖片');
    const atIn = $('[data-handat]', d.V)?.value || '', at = atIn || pubLocal(new Date());
    b.disabled = true; const old = b.textContent; b.textContent = d.images.length ? '上傳圖片中…' : '同步中…';
    try {
      const imgOut = [];
      for (const data of d.images) {
        const iid = 'img_' + uid(); await pubIdbDo('readwrite', (st) => st.put(data, iid));
        if (!(await pubImgUp(iid, data))) { pubImgDrop([...imgOut.map((x) => x.id), iid]); throw new Error('圖片傳不到雲端，請檢查網路後再按一次'); }
        imgOut.push({ id: iid, up: true });
      }
      const L = pubList();
      L.push({ id: 'pub_' + uid(), src: d.ctx === 'trend' ? 'tr' : 'th', ref: d.i?.id || '', name: d.i?.name || '串文', url: d.url, note: '', tpl: '', at, status: 'sched', manual: true,
        post1: d.post1, post2: d.post2, tplUsed: d.i?.thread?.template || '', imgs: [], imgOut, imgAt: d.imgAt, createdAt: new Date().toISOString() });
      pubSave(L);
      b.textContent = '同步中…'; await syncNow();
      toast(syncDirty ? '已放進發布清單，但同步失敗：請按右上角同步再試一次' : `已交給「${h.name}」，${atIn ? `${atIn.replace('T', ' ')} 發布` : '一分鐘內會發布'}；結果可在「發布清單」看`);
    } catch (e) { toast(e.message || String(e)); }
    b.disabled = false; b.textContent = old;
  },
  thRelayStart() {
    const i = thItem(), text = thNoAff(($('#thPost')?.value || i?.thread?.post1 || '').trim());
    if (!text) { toast('第一則是空的'); return; }
    const used = thHas(i) ? thPics(i).filter((q) => q.use) : [];
    const list = [{ label: '第一則文字', to: '第一則', text: () => text },
      ...used.map((p, n) => ({ label: `第 ${n + 1} 張圖`, to: '第二則', k: p.k })),
      { label: '第二則文字', to: '第二則', text: () => ($('#thReply')?.value || '').trim() }];
    th.relay = { id: i.id, list, n: 0, away: false };
    thRelayCopy();
    // 不帶文字：Threads 的發文連結遇到表情符號會變成「?」，一律用貼上的
    const w = window.open('https://www.threads.com/intent/post', '_blank', 'noopener');
    if (w === null) toast('Threads 沒有跳出的話，請允許這個網站開啟彈出視窗');
    if (!used.length && thHas(i) === false && i.thread?.pics?.length) toast('重新整理後原圖已不在，這次不會複製圖片');
  },
  thRelayPrev() { const r = th.relay; if (r && r.n > 0) { r.n--; thRelayCopy(); } },
  thRelayNext() { const r = th.relay; if (r && r.n < r.list.length - 1) { r.n++; thRelayCopy(); } },
  thRelayAgain() { thRelayCopy(); },
  thCopyTags(b) { const t = thItem()?.thread?.tags; if (t?.length) copy(t.join(' '), b); },
  thCopyUrl(b) { const i = thItem(); if (i) copy(i.aff, b); },
  thOvAdd(b) { const i = thItem(), p = i?.thread?.pics?.find((q) => q.k === +b.dataset.k); if (!p) return; p.ov.push({ t: '重點文字', box: [450, 200, 550, 800], c: 'red' }); save.i(); thRedrawOut(); },
  thOvSz(b) { const { k, o } = thP(`${b.dataset.k}:${b.dataset.j}`); if (!o) return; o.s = Math.round(Math.min(4, Math.max(0.3, (+o.s || 1) * +b.dataset.d)) * 100) / 100; save.i(); thDraw(k); },
  thHlAdd(b) { const p = thItem()?.thread?.pics?.find((q) => q.k === +b.dataset.k); if (!p) return; (p.hl ||= []).push({ box: [440, 300, 560, 700], why: '' }); save.i(); thRedrawOut(); },
  thHlDel(b) { const p = thItem()?.thread?.pics?.find((q) => q.k === +b.dataset.k); if (!p?.hl) return; p.hl.splice(+b.dataset.j, 1); save.i(); thRedrawOut(); },
  thOvDel(b) { const i = thItem(), p = i?.thread?.pics?.find((q) => q.k === +b.dataset.k); if (!p) return; p.ov.splice(+b.dataset.j, 1); save.i(); thRedrawOut(); },
  // 電腦：在點擊當下同步產生並下載（非同步才下載會被 Chrome 當成自動下載而擋掉）；全部要發的圖片打包成一個 ZIP
  thDlOne(b) {
    if (!thHas(thItem())) return;
    const f = thFile(+b.dataset.k); if (!f) return;
    if (thMobile()) { thShare([f]).then((ok) => { if (!ok) thDlBlob(f, f.name); }); return; }
    thDlBlob(f, f.name);
  },
  thDlAll() {
    const i = thItem(); if (!thHas(i)) return;
    const files = thPics(i).filter((q) => q.use).map((p) => thFile(p.k)).filter(Boolean); if (!files.length) return;
    if (thMobile()) { thShare(files).then((ok) => { if (!ok) thDlZip(files); }); return; }
    if (files.length === 1) thDlBlob(files[0], files[0].name); else thDlZip(files);
    toast(files.length === 1 ? '已下載 1 張' : `已下載 ZIP（${files.length} 張圖片）`);
  },
  thNew() { store.set('thLast', ''); th.imgs = []; th.for = ''; const u = $('#thUrl'), n = $('#thNote'); if (u) u.value = ''; if (n) n.value = ''; renderThread(); window.scrollTo(0, 0); },
});

const thP = (s) => { const [k, j] = String(s).split(':').map(Number); const p = thItem()?.thread?.pics?.find((q) => q.k === k); return { k, j, p, o: p?.ov[j] }; };
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'thPhoto' || t.id === 'trPhoto') thLoad(t.files);
  else if (t.dataset.thc) { const { k, o } = thP(t.dataset.thc); if (o) { o.c = t.value; save.i(); thDraw(k); } }
  else if (t.dataset.thuse) { const p = thItem()?.thread?.pics?.find((q) => q.k === +t.dataset.thuse); if (p) { p.use = t.checked; if (t.checked && p.order > 90) p.order = 90; save.i(); thRedrawOut(); } }
});
// 貼上的分潤連結如果是清單裡的商品，補充說明自動帶入商品名稱（已有內容就不覆蓋）
function thAutoNote() {
  const u = ($('#thUrl')?.value || '').trim(), n = $('#thNote'); if (!u || !n || n.value.trim()) return;
  const i = items.find((x) => x.aff && x.aff.trim() === u); if (i) n.value = `商品：${i.name}`;
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'thUrl') thAutoNote();
  if (e.target.id === 'thTpl') { store.set('thTpl', e.target.value); const h = $('#thTplHint'); if (h) h.textContent = `建議圖片：${(TH_TPL[e.target.value] || TH_TPL[''])[1]}`; }
  if (e.target.dataset?.thov) { const { k, o } = thP(e.target.dataset.thov); if (o) { o.t = e.target.value; clearTimeout(th.st); th.st = setTimeout(() => save.i(), 600); thDraw(k); } }
});
// 在圖上拖曳標註文字
const thPt = (cv, e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
// 在圖上拖曳標註文字：按住文字＝移動；按住右下角白點＝放大縮小
const thHitAt = (k, q) => {
  const hit = th.imgs[k]?.hit || [];
  for (let j = hit.length - 1; j >= 0; j--) { const h = hit[j]; if (h && Math.hypot(q.x - (h.x + h.w), q.y - (h.y + h.h)) <= h.r * 1.8) return { j, mode: 'size', h }; }
  for (let j = hit.length - 1; j >= 0; j--) { const h = hit[j]; if (h && q.x >= h.x && q.x <= h.x + h.w && q.y >= h.y && q.y <= h.y + h.h) return { j, mode: 'move', h }; }
  const hh = th.imgs[k]?.hh || [];
  for (let j = hh.length - 1; j >= 0; j--) { const h = hh[j]; if (h.r && Math.hypot(q.x - (h.x + h.w), q.y - (h.y + h.h)) <= h.r * 1.8) return { j, mode: 'hsize', h, hl: true }; }
  // 圈選：點在橢圓的線附近或內部都算
  for (let j = hh.length - 1; j >= 0; j--) { const h = hh[j], ex = (q.x - (h.x + h.w / 2)) / (h.w / 2 + 12), ey = (q.y - (h.y + h.h / 2)) / (h.h / 2 + 12); if (ex * ex + ey * ey <= 1) return { j, mode: 'move', h, hl: true }; }
  return null;
};
document.addEventListener('pointerdown', (e) => {
  const cv = e.target.closest?.('.th-cv'); if (!cv) return;
  const k = +cv.dataset.k, q = thPt(cv, e), f = thHitAt(k, q); if (!f) return;
  const pic = thItem()?.thread?.pics?.find((z) => z.k === k), o = f.hl ? pic?.hl?.[f.j] : pic?.ov[f.j]; if (!o) return;
  const c = { x: f.h.x + f.h.w / 2, y: f.h.y + f.h.h / 2 };
  th.drag = { cv, k, o, mode: f.mode, sx: q.x, sy: q.y, box: o.box.slice(), c, d0: Math.max(8, Math.hypot(q.x - c.x, q.y - c.y)), s0: +o.s || 1 };
  cv.setPointerCapture(e.pointerId); e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  const d = th.drag;
  if (!d) { const cv = e.target.closest?.('.th-cv'); if (cv) { const f = thHitAt(+cv.dataset.k, thPt(cv, e)); cv.style.cursor = !f ? 'default' : f.mode === 'size' || f.mode === 'hsize' ? 'nwse-resize' : 'move'; } return; }
  const q = thPt(d.cv, e), cl = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  if (d.mode === 'hsize') {   // 圈選縮放：中心不動，依拖曳距離改變大小
    const r = Math.hypot(q.x - d.c.x, q.y - d.c.y) / d.d0, cy = (d.box[0] + d.box[2]) / 2, cx = (d.box[1] + d.box[3]) / 2, hy = Math.max(10, (d.box[2] - d.box[0]) / 2 * r), hx = Math.max(15, (d.box[3] - d.box[1]) / 2 * r);
    d.o.box = [cl(cy - hy, 0, 1000), cl(cx - hx, 0, 1000), cl(cy + hy, 0, 1000), cl(cx + hx, 0, 1000)].map((v) => Math.round(v)); thDraw(d.k); return;
  }
  if (d.mode === 'size') { d.o.s = Math.round(cl(d.s0 * Math.hypot(q.x - d.c.x, q.y - d.c.y) / d.d0, 0.3, 4) * 100) / 100; thDraw(d.k); return; }
  const dx = cl((q.x - d.sx) / d.cv.width * 1000, -d.box[1], 1000 - d.box[3]), dy = cl((q.y - d.sy) / d.cv.height * 1000, -d.box[0], 1000 - d.box[2]);
  d.o.box = [d.box[0] + dy, d.box[1] + dx, d.box[2] + dy, d.box[3] + dx].map((v) => Math.round(v)); thDraw(d.k);
});
document.addEventListener('pointerup', () => { if (th.drag) { th.drag = null; save.i(); } });

VIEWS.push('thread');
RENDER.thread = renderThread;
if (location.hash === '#thread') route();
