// 酷澎台灣 Partners API 共用呼叫：伺服器端簽章（HMAC-SHA256）。/api/coupang（管理端）與 /api/shop（公開商店）共用。
// 金鑰只來自環境變數 COUPANG_ACCESS_KEY、COUPANG_SECRET_KEY（不回傳、不寫日誌）。
import { createHmac } from 'node:crypto';

const HOST = 'https://api-gateway.tw.coupang.com';
export const BASE = '/v2/providers/affiliate_open_api/apis/openapi/v1';

export const cpKeys = () => ({ ak: (process.env.COUPANG_ACCESS_KEY || '').trim(), sk: (process.env.COUPANG_SECRET_KEY || '').trim() });

function auth(method, path, query, ak, sk) {
  const dt = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '').slice(2);   // yyMMddTHHmmssZ（GMT）
  const sig = createHmac('sha256', sk).update(dt + method + path + query).digest('hex');
  return `CEA algorithm=HmacSHA256, access-key=${ak}, signed-date=${dt}, signature=${sig}`;
}

// 回傳 { ok: true, data } 或 { ok: false, status, error, retryAfter? }；不丟例外
export async function cpCall(method, sub, query = '', payload = null, timeout = 15000) {
  const { ak, sk } = cpKeys();
  if (!ak || !sk) return { ok: false, status: 503, error: '伺服器未設定酷澎 Partners API 金鑰（COUPANG_ACCESS_KEY／COUPANG_SECRET_KEY）' };
  const path = BASE + sub, ctl = new AbortController(), to = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(`${HOST}${path}${query ? '?' + query : ''}`, {
      method, signal: ctl.signal,
      headers: { Authorization: auth(method, path, query, ak, sk), 'Content-Type': 'application/json;charset=UTF-8' },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = null; }
    if (r.status === 429) return { ok: false, status: 429, error: '酷澎 API 呼叫太頻繁，請稍後再試', retryAfter: 60 };
    if (!r.ok || !j || String(j.rCode) !== '0') {
      const msg = j?.rMessage || j?.message || `HTTP ${r.status}`;
      return { ok: false, status: r.status >= 400 && r.status < 500 ? 400 : 502, error: `酷澎 API 回應錯誤：${String(msg).slice(0, 200)}` };
    }
    return { ok: true, data: j.data };
  } catch (e) {
    return { ok: false, status: 504, error: e.name === 'AbortError' ? '酷澎 API 連線逾時，請重試' : '無法連線到酷澎 API' };
  } finally { clearTimeout(to); }
}
