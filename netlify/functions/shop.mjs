// /api/shop — 公開購物頁（/shop）用的酷澎商品清單。不需要存取碼，所以只開放唯讀的商品清單：
//   GET /api/shop?m=gold        每日特價
//   GET /api/shop?m=1001…1015   各分類熱銷排行
// 結果存進 Netlify Blobs 一小時（不論多少人逛，每個分類每小時最多呼叫酷澎一次）；酷澎暫時失敗時沿用舊資料。
// 只回傳公開欄位；商品連結用 API 回傳的夥伴追蹤網址，且只允許酷澎網域。
import { getStore } from '@netlify/blobs';
import { cpCall } from '../lib/coupang-api.mjs';

export const config = { path: '/api/shop' };

const TTL = 60 * 60e3;
const CATS = new Set(['gold', ...Array.from({ length: 15 }, (_, k) => String(1001 + k))]);
const CP_HOST = /(^|\.)coupang\.com$|^coupa\.ng$/i;
const CP_IMG = /(^|\.)(coupangcdn\.com|coupang\.com)$/i;

const json = (status, obj, cache = 'no-store') => new Response(JSON.stringify(obj), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, ...(status === 200 ? { 'Netlify-CDN-Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600' } : {}) },
});
const okUrl = (u, re) => { try { const x = new URL(String(u)); return x.protocol === 'https:' && re.test(x.hostname) ? x.href.slice(0, 1500) : ''; } catch { return ''; } };
const num = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.round(x) : 0; };
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);

function prod(p) {
  const url = okUrl(p.productUrl, CP_HOST), img = okUrl(p.productImage, CP_IMG), name = txt(p.productName, 160);
  if (!url || !img || !name) return null;
  const price = num(p.productPrice), first = num(p.firstPurchasePrice);
  return { id: txt(p.productId, 20), name, price, first: first && first < price ? first : 0, img, url, cat: txt(p.categoryName, 30), rocket: !!p.isRocket, free: !!p.isFreeShipping };
}

export default async (req) => {
  if (req.method !== 'GET') return json(405, { ok: false, error: 'Method not allowed' });
  const m = new URL(req.url).searchParams.get('m') || 'gold';
  if (!CATS.has(m)) return json(400, { ok: false, error: '沒有這個分類' });

  let st = null, old = null;
  try { st = getStore({ name: 'shoopee-shop' }); old = await st.get(`m/${m}`, { type: 'json' }); } catch { st = null; }
  if (old && Date.now() - old.at < TTL) return json(200, { ok: true, at: old.at, list: old.list }, 'public, max-age=300');

  const r = m === 'gold'
    ? await cpCall('GET', '/products/goldbox', 'imageSize=512x512')
    : await cpCall('GET', `/products/bestcategories/${m}`, 'limit=40&imageSize=512x512');
  if (!r.ok) {
    if (old?.list?.length) return json(200, { ok: true, at: old.at, stale: true, list: old.list }, 'public, max-age=120');
    return json(r.status === 503 ? 503 : 502, { ok: false, error: r.status === 503 ? '商店還沒設定好，請稍後再來' : '商品暫時讀不到，請稍後再試' });
  }
  const seen = new Set(), list = [];
  for (const p of Array.isArray(r.data) ? r.data : []) {
    const x = prod(p);
    if (x && !seen.has(x.id)) { seen.add(x.id); list.push(x); }
    if (list.length >= 40) break;
  }
  const at = Date.now();
  if (st && list.length) { try { await st.setJSON(`m/${m}`, { at, list }); } catch {} }
  return json(200, { ok: true, at, list }, 'public, max-age=300');
};
