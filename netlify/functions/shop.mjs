// /api/shop — 公開購物頁（/shop）用的酷澎資料。不需要存取碼，所以只開放唯讀清單：
//   GET /api/shop?m=gold        每日特價
//   GET /api/shop?m=1001…1015   各大類熱銷排行
//   GET /api/shop?m=hotcats     熱門分類（即時排名）     m=h<分類ID>  該熱門分類的商品
//   GET /api/shop?m=events      酷澎熱門活動（附活動分潤連結）  m=e<活動ID>  該活動的商品
//   GET /api/shop?m=search&q=…  到酷澎搜尋（網站清單裡找不到時用；同一個關鍵字存 10 分鐘，全站每小時最多實際搜尋 40 次）
// 熱門分類與活動的 ID 必須在目前的清單裡，避免被拿來任意呼叫酷澎。
// 結果存進 Netlify Blobs 一小時（不論多少人逛，每份清單每小時最多呼叫酷澎一次）；酷澎暫時失敗時沿用舊資料。
// 只回傳公開欄位；連結都是用站長金鑰產生的夥伴連結，且只允許酷澎網域。
import { getStore } from '@netlify/blobs';
import { createHash } from 'node:crypto';
import { cpCall } from '../lib/coupang-api.mjs';

export const config = { path: '/api/shop' };

// 更新方式比照 Tomatopick 管理端：資料只暫存 10 分鐘，客人打開網站就會拿到 10 分鐘內的最新酷澎資料
const TTL = 10 * 60e3;
// 已經產生過的夥伴短網址（商品／活動 ID → 網址）：重新抓清單時沿用，不必每 10 分鐘重新產生
const linkMemo = new Map();
const remember = (list) => { for (const x of list || []) if (x?.id && x.url) { linkMemo.delete(x.id); linkMemo.set(x.id, x.url); } while (linkMemo.size > 3000) linkMemo.delete(linkMemo.keys().next().value); };
const BEST = new Set(Array.from({ length: 15 }, (_, k) => String(1001 + k)));
const IMG = 'imageSize=512x512';
const CP_HOST = /(^|\.)coupang\.com$|^coupa\.ng$/i;
const CP_IMG = /(^|\.)(coupangcdn\.com|coupang\.com)$/i;

const json = (status, obj, cache = 'no-store', cdn = true) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, ...(status === 200 && cdn ? { 'Netlify-CDN-Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600' } : {}) },
});
// 圖片網址可能是 //… 或 http://…：一律補成 https
const fixProto = (u) => { const v = String(u ?? '').trim(); return v.startsWith('//') ? 'https:' + v : v.replace(/^http:\/\//i, 'https://'); };
const okUrl = (u, re) => { try { const x = new URL(fixProto(u)); return x.protocol === 'https:' && re.test(x.hostname) ? x.href.slice(0, 1500) : ''; } catch { return ''; } };
const num = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.round(x) : 0; };
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);
const pid = (v) => (/^\d{1,18}$/.test(String(v ?? '')) ? String(v) : '');

function prod(p) {
  const id = pid(p.productId), img = okUrl(p.productImage, CP_IMG), name = txt(p.productName, 160);
  if (!id || !img || !name) return { why: !id ? 'noId' : !img ? 'noImg' : 'noName' };
  const price = num(p.productPrice), first = num(p.firstPurchasePrice);
  return { id, name, price, first: first && first < price ? first : 0, img, url: okUrl(p.productUrl, CP_HOST), cat: txt(p.categoryName, 30), rocket: !!p.isRocket, free: !!p.isFreeShipping };
}
// 沒有追蹤網址的商品：用 /deeplink 換成夥伴短網址（一次最多 20 個）
async function fillLinks(list) {
  for (const x of list) if (!x.url && linkMemo.has(x.id)) x.url = linkMemo.get(x.id);
  const need = list.filter((x) => !x.url);
  for (let k = 0; k < need.length; k += 20) {
    const part = need.slice(k, k + 20);
    const r = await cpCall('POST', '/deeplink', '', { coupangUrls: part.map((x) => `https://www.tw.coupang.com/products/${x.id}`) });
    if (!r.ok || !Array.isArray(r.data)) continue;
    for (const d of r.data) {
      const m = String(d?.originalUrl || '').match(/products\/(\d+)/), x = m && part.find((y) => y.id === m[1]);
      if (x) x.url = okUrl(d.shortenUrl, CP_HOST) || okUrl(d.landingUrl, CP_HOST);
    }
  }
  remember(list);
  return list.filter((x) => x.url);
}

// 酷澎商品陣列 → 公開商品清單（沒有追蹤網址的補夥伴短網址）
async function products(r) {
  const raw = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.productData) ? r.data.productData : [];
  const seen = new Set(), why = {};
  let list = [];
  for (const p of raw) {
    const x = prod(p || {});
    if (x.why) { why[x.why] = (why[x.why] || 0) + 1; continue; }
    if (!seen.has(x.id)) { seen.add(x.id); list.push(x); }
    if (list.length >= 40) break;
  }
  const noUrl = list.filter((x) => !x.url).length;
  list = await fillLinks(list);
  return { data: { list }, empty: list.length ? null : { raw: raw.length, type: Array.isArray(r.data) ? 'array' : typeof r.data, ...why, noUrl } };
}
// 活動連結：帶 ev_活動ID 追蹤參數（和管理端相同，點擊統計才能算出每個活動的成效）
async function eventLink(id) {
  const r = await cpCall('POST', '/deeplink', '', { coupangUrls: [`https://pages.tw.coupang.com/f/${id}`], subParam: `ev_${id}` });
  const d = r.ok && Array.isArray(r.data) ? r.data[0] : null;
  return d ? okUrl(d.shortenUrl, CP_HOST) || okUrl(d.landingUrl, CP_HOST) : '';
}
const ymd = (v) => txt(v, 10).replace(/[^\d-]/g, '');
const twToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

async function build(m, get) {
  if (m === 'gold') { const r = await cpCall('GET', '/products/goldbox', IMG); return r.ok ? products(r) : r; }
  if (BEST.has(m)) { const r = await cpCall('GET', `/products/bestcategories/${m}`, `limit=40&${IMG}`); return r.ok ? products(r) : r; }
  if (m === 'hotcats') {
    const r = await cpCall('GET', '/products/hotcategories', 'top=30'); if (!r.ok) return r;
    const cats = (Array.isArray(r.data) ? r.data : []).map((c) => ({ id: pid(c.categoryId), name: txt(c.categoryName, 30), rank: num(c.rank) }))
      .filter((c) => c.id && c.name).slice(0, 30);
    return { data: { cats }, empty: cats.length ? null : { raw: 0 } };
  }
  if (m === 'events') {
    const r = await cpCall('GET', '/events', 'limit=30'); if (!r.ok) return r;
    const today = twToday();
    const evs = (Array.isArray(r.data) ? r.data : []).map((e) => ({ id: pid(e.eventId), name: txt(e.eventName, 80), banner: okUrl(e.bannerImageUrl, CP_IMG), count: num(e.productCount), start: ymd(e.startDate), end: ymd(e.endDate) }))
      .filter((e) => e.id && e.name && (!e.end || e.end >= today)).slice(0, 12);
    await Promise.all(evs.map(async (e) => { e.url = linkMemo.get('ev' + e.id) || await eventLink(e.id); if (e.url) linkMemo.set('ev' + e.id, e.url); }));
    const events = evs.filter((e) => e.url);
    return { data: { events }, empty: events.length ? null : { raw: evs.length } };
  }
  const h = m.match(/^h(\d{1,12})$/), e = m.match(/^e(\d{1,12})$/);
  if (h) {
    const hc = await get('hotcats');
    if (!hc.data?.cats?.some((c) => c.id === h[1])) return { status: 404, error: '這個熱門分類已經下架' };
    const r = await cpCall('GET', `/products/hotcategories/${h[1]}`, `limit=40&${IMG}`); return r.ok ? products(r) : r;
  }
  if (e) {
    const ev = await get('events');
    if (!ev.data?.events?.some((x) => x.id === e[1])) return { status: 404, error: '這個活動已經結束' };
    const r = await cpCall('GET', `/events/${e[1]}/products`, `limit=40&offset=0&${IMG}`); return r.ok ? products(r) : r;
  }
  return { status: 400, error: '沒有這個分類' };
}

// 讀快取；過期才重建。回傳 { at, data, stale? } 或 { status, error }
async function get(st, m) {
  let old = null;
  try { old = st && (await st.get(`m/${m}`, { type: 'json' })); } catch {}
  if (old && !old.data && old.list) old = { at: old.at, data: { list: old.list } };   // 舊格式
  if (old && Date.now() - old.at < TTL) return old;
  remember(old?.data?.list); for (const e of old?.data?.events || []) if (e.url) linkMemo.set('ev' + e.id, e.url);
  const res = await build(m, (k) => get(st, k));
  if (res.status) return old?.data ? { ...old, stale: true } : res;
  const at = Date.now();
  if (res.empty) return { at, data: res.data, empty: res.empty };
  if (st) { try { await st.setJSON(`m/${m}`, { at, data: res.data }); } catch {} }
  return { at, data: res.data };
}

/* ---------- 到酷澎搜尋 ---------- */
const SEARCH_TTL = 10 * 60e3, SEARCH_PER_HOUR = 40;
const kwOf = (v) => String(v ?? '').normalize('NFC').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 30);
async function search(st, q) {
  const kw = kwOf(q);
  if (kw.length < 1) return json(400, { ok: false, error: '請輸入關鍵字' });
  const key = `s/${createHash('sha256').update(kw).digest('hex').slice(0, 32)}`;
  const old = st ? await st.get(key, { type: 'json' }).catch(() => null) : null;
  if (old && Date.now() - old.at < SEARCH_TTL) return json(200, { ok: true, at: old.at, list: old.list }, 'public, max-age=60');
  // 全站每小時的實際搜尋次數上限（酷澎搜尋 API 有額度限制）
  const hour = new Date().toISOString().slice(0, 13);
  if (st) {
    const rl = await st.get('rl/search', { type: 'json' }).catch(() => null);
    const n = rl?.hour === hour ? rl.n : 0;
    if (n >= SEARCH_PER_HOUR) return old?.list ? json(200, { ok: true, at: old.at, stale: true, list: old.list }) : json(429, { ok: false, error: '現在搜尋的人太多了，請過幾分鐘再試' });
    await st.setJSON('rl/search', { hour, n: n + 1 }).catch(() => {});
  }
  const r = await cpCall('GET', '/products/search', `keyword=${encodeURIComponent(kw)}&limit=10&${IMG}`);
  if (!r.ok) return old?.list ? json(200, { ok: true, at: old.at, stale: true, list: old.list }) : json(r.status === 429 ? 429 : 502, { ok: false, error: r.status === 429 ? '現在搜尋的人太多了，請過幾分鐘再試' : '酷澎搜尋暫時沒有回應，請稍後再試' });
  const { data } = await products(r), at = Date.now();
  if (st) await st.setJSON(key, { at, list: data.list }).catch(() => {});
  return json(200, { ok: true, at, list: data.list }, data.list.length ? 'public, max-age=60' : 'no-store', data.list.length ? true : false);
}

export default async (req) => {
  if (req.method !== 'GET') return json(405, { ok: false, error: 'Method not allowed' });
  const url = new URL(req.url), m = url.searchParams.get('m') || 'gold';
  if (m === 'search') { let s0 = null; try { s0 = getStore({ name: 'shoopee-shop' }); } catch {} return search(s0, url.searchParams.get('q')); }
  if (!/^(gold|hotcats|events|\d{4}|[he]\d{1,12})$/.test(m)) return json(400, { ok: false, error: '沒有這個分類' });
  let st = null;
  try { st = getStore({ name: 'shoopee-shop' }); } catch {}
  const r = await get(st, m);
  if (r.status) {
    const msg = r.status === 503 ? '商店還沒設定好，請稍後再來' : r.status === 404 || r.status === 400 ? r.error : '商品暫時讀不到，請稍後再試';
    return json(r.status === 503 ? 503 : r.status === 404 || r.status === 400 ? r.status : 502, { ok: false, error: msg });
  }
  // 空清單不進 CDN 快取，並附上被濾掉的原因（只有數量，方便排查）
  if (r.empty) return json(200, { ok: true, at: r.at, ...r.data, empty: r.empty }, 'no-store', false);
  return json(200, { ok: true, at: r.at, ...(r.stale ? { stale: true } : {}), ...r.data }, 'public, max-age=60');
};
