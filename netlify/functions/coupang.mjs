// /api/coupang — 酷澎台灣 Partners API 代理：操作白名單、伺服器端簽章（HMAC-SHA256）。
// 金鑰只來自環境變數 COUPANG_ACCESS_KEY、COUPANG_SECRET_KEY（不回傳、不寫日誌）；有設 ACCESS_CODE 時需帶 x-access-code。
import { createHmac } from 'node:crypto';

const HOST = 'https://api-gateway.tw.coupang.com';
const BASE = '/v2/providers/affiliate_open_api/apis/openapi/v1';
const TIMEOUT = 15000;
// 同一個函式實例內的短暫快取，避免重複呼叫（商品 10 分鐘、報表 30 分鐘）
const cache = new Map();
const CACHE_MAX = 200;

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const int = (v, lo, hi, d) => { const x = Math.floor(Number(v)); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const id = (v) => (/^\d{1,18}$/.test(String(v ?? '')) ? String(v) : '');
const ymd = (v) => (/^20\d{6}$/.test(String(v ?? '')) ? String(v) : '');
const dayDiff = (a, b) => (Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6)) - Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6))) / 864e5;
const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

// 各操作 → [method, path, query, body, 快取秒數]；參數一律在這裡驗證
function plan(op, p) {
  const img = '512x512';
  switch (op) {
    case 'best': { const c = int(p.categoryId, 1001, 1099, 0); if (!c) return null; return ['GET', `/products/bestcategories/${c}`, qs({ limit: int(p.limit, 1, 100, 50), imageSize: img }), null, 600]; }
    case 'hotcats': return ['GET', '/products/hotcategories', qs({ top: int(p.top, 1, 100, 30) }), null, 600];
    case 'hot': { const c = id(p.categoryId); if (!c) return null; return ['GET', `/products/hotcategories/${c}`, qs({ limit: int(p.limit, 1, 100, 50), imageSize: img }), null, 600]; }
    case 'goldbox': return ['GET', '/products/goldbox', qs({ imageSize: img }), null, 600];
    case 'search': {
      const k = String(p.keyword ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 50); if (!k) return null;
      return ['GET', '/products/search', qs({ keyword: k, limit: int(p.limit, 1, 10, 10), imageSize: img }), null, 600];
    }
    case 'events': return ['GET', '/events', qs({ limit: int(p.limit, 1, 100, 30) }), null, 600];
    case 'eventProducts': { const e = id(p.eventId); if (!e) return null; return ['GET', `/events/${e}/products`, qs({ limit: int(p.limit, 1, 100, 50), offset: int(p.offset, 0, 10000, 0), imageSize: img }), null, 600]; }
    case 'commission': case 'orders': case 'clicks': case 'cancels': {
      const a = ymd(p.startDate), b = ymd(p.endDate);
      if (!a || !b || a < '20181101' || dayDiff(a, b) < 0 || dayDiff(a, b) > 30) return null;
      return ['GET', `/reports/${op}`, qs({ startDate: a, endDate: b, page: int(p.page, 0, 100, 0) }), null, 600];   // 報表快取 10 分鐘
    }
    case 'link': {
      // 商品 ID 或活動 ID → 夥伴短網址（coupa.ng）
      const urls = [...(Array.isArray(p.productIds) ? p.productIds : []).map(id).filter(Boolean).map((x) => `https://www.tw.coupang.com/products/${x}`),
        ...(Array.isArray(p.eventIds) ? p.eventIds : []).map(id).filter(Boolean).map((x) => `https://pages.tw.coupang.com/f/${x}`)].slice(0, 20);
      if (!urls.length) return null;
      // subParam：第二追蹤參數（例如 ev_3055），訂單報表會帶回來，用來統計每個活動連結的成效
      const sp = /^[A-Za-z0-9_-]{1,40}$/.test(String(p.subParam || '')) ? String(p.subParam) : '';
      return ['POST', '/deeplink', '', { coupangUrls: urls, ...(sp ? { subParam: sp } : {}) }, 86400];
    }
    default: return null;
  }
}

function auth(method, path, query, ak, sk) {
  const dt = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '').slice(2);   // yyMMddTHHmmssZ（GMT）
  const sig = createHmac('sha256', sk).update(dt + method + path + query).digest('hex');
  return `CEA algorithm=HmacSHA256, access-key=${ak}, signed-date=${dt}, signature=${sig}`;
}

export default async (req) => {
  const ak = (process.env.COUPANG_ACCESS_KEY || '').trim(), sk = (process.env.COUPANG_SECRET_KEY || '').trim();
  const code = process.env.ACCESS_CODE;
  if (req.method === 'GET') return json(200, { ok: true, hasKey: !!(ak && sk) });
  if (req.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed' });
  if (code && req.headers.get('x-access-code') !== code) return json(401, { ok: false, error: '存取碼錯誤或未填寫' });
  if (!ak || !sk) return json(503, { ok: false, error: '伺服器未設定酷澎 Partners API 金鑰（COUPANG_ACCESS_KEY／COUPANG_SECRET_KEY）' });

  const raw = await req.text();
  if (raw.length > 4096) return json(400, { ok: false, error: '資料過大' });
  let body; try { body = JSON.parse(raw); } catch { return json(400, { ok: false, error: '請求格式錯誤' }); }
  const p = body?.params && typeof body.params === 'object' ? body.params : {};
  const pl = plan(String(body?.op || ''), p);
  if (!pl) return json(400, { ok: false, error: '操作或參數不合法' });
  const [method, sub, query, payload, ttl] = pl;
  const path = BASE + sub, ck = `${method} ${path}?${query} ${payload ? JSON.stringify(payload) : ''}`;
  const hit = cache.get(ck);
  if (hit && hit.exp > Date.now() && !p.fresh) return json(200, { ok: true, cached: true, at: hit.at, data: hit.data });

  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(`${HOST}${path}${query ? '?' + query : ''}`, {
      method, signal: ctl.signal,
      headers: { Authorization: auth(method, path, query, ak, sk), 'Content-Type': 'application/json;charset=UTF-8' },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = null; }
    if (r.status === 429) return json(429, { ok: false, error: '酷澎 API 呼叫太頻繁，請稍後再試', retryAfter: 60 });
    if (!r.ok || !j || String(j.rCode) !== '0') {
      const msg = j?.rMessage || j?.message || `HTTP ${r.status}`;
      return json(r.status >= 400 && r.status < 500 ? 400 : 502, { ok: false, error: `酷澎 API 回應錯誤：${String(msg).slice(0, 200)}` });
    }
    const at = new Date().toISOString();
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(ck, { exp: Date.now() + ttl * 1000, at, data: j.data });
    return json(200, { ok: true, at, data: j.data });
  } catch (e) {
    return json(504, { ok: false, error: e.name === 'AbortError' ? '酷澎 API 連線逾時，請重試' : '無法連線到酷澎 API' });
  } finally { clearTimeout(to); }
};

export const config = { path: '/api/coupang' };
