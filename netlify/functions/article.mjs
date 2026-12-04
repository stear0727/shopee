// /api/article：讀取使用者提供的文章連結，取出標題、來源與內文（給「趨勢貼文」頁用）
// 安全：只允許 http／https、擋本機與內網位址（每次轉址都重新檢查）、限制大小與時間；不保存文章內容。
import { lookup } from 'node:dns/promises';
import net from 'node:net';

export const config = { path: '/api/article' };

const MAX_BYTES = 2_000_000, TIMEOUT = 10000, MAX_TEXT = 9000;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

// 內網、本機、保留位址
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x.startsWith('::ffff:')) return privateIp(x.slice(7));
  return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80') || x.startsWith('ff');
}
async function safeUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error('連結格式不正確'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('只支援 http／https 連結');
  if (u.username || u.password) throw new Error('連結格式不正確');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.local$|\.internal$/i.test(host)) throw new Error('不支援這個連結');
  const ips = net.isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => { throw new Error('找不到這個網站'); })).map((r) => r.address);
  if (!ips.length || ips.some(privateIp)) throw new Error('不支援這個連結');
  return u;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', middot: '·' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? (() => { const c = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; })() : ENT[e.toLowerCase()] ?? m));
const strip = (h) => decode(h.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const meta = (h, k) => { const re = new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*>`, 'i'), m = h.match(re); const c = m?.[0].match(/content=["']([^"']*)["']/i); return c ? decode(c[1]).trim() : ''; };

function extract(html) {
  const h = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|iframe|template|form|button|select)[\s\S]*?<\/\1>/gi, ' ');
  const title = meta(h, 'og:title') || strip(h.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
  const site = meta(h, 'og:site_name') || meta(h, 'application-name');
  const desc = meta(h, 'og:description') || meta(h, 'description');
  const date = meta(h, 'article:published_time') || meta(h, 'pubdate') || meta(h, 'date');
  // 內文：優先 <article>，沒有就取全頁；收集段落與小標
  const scope = (h.match(/<article[\s\S]*?<\/article>/gi) || []).sort((a, b) => b.length - a.length)[0] || h.replace(/<(header|footer|nav|aside)[\s\S]*?<\/\1>/gi, ' ');
  const paras = [];
  for (const m of scope.matchAll(/<(p|h2|h3|li|blockquote)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const t = strip(m[2]).replace(/\n+/g, ' ');
    if (t.length >= (m[1].toLowerCase() === 'p' ? 12 : 6) && !/^(分享|延伸閱讀|相關新聞|更多|訂閱|廣告|看更多|推薦閱讀|熱門|點我|下載|加入)/.test(t)) paras.push(t);
  }
  const seen = new Set(), body = paras.filter((t) => (seen.has(t) ? false : seen.add(t))).join('\n');
  return { title: title.slice(0, 200), site: site.slice(0, 60), desc: desc.slice(0, 400), date: date.slice(0, 40), text: (body || desc).slice(0, MAX_TEXT) };
}

export default async (req) => {
  const code = process.env.ACCESS_CODE;
  if (req.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed' });
  if (code && req.headers.get('x-access-code') !== code) return json(401, { ok: false, error: '存取碼錯誤或未填寫' });
  let url;
  try { url = String((await req.json())?.url || '').trim().slice(0, 2000); } catch { return json(400, { ok: false, error: '請求格式錯誤' }); }
  if (!url) return json(400, { ok: false, error: '請輸入文章連結' });
  try {
    let u = await safeUrl(url), r;
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), TIMEOUT);
    try {
      for (let hop = 0; ; hop++) {
        r = await fetch(u, { redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'zh-TW,zh;q=0.9' } });
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
          if (hop >= 4) throw new Error('轉址太多次');
          u = await safeUrl(new URL(r.headers.get('location'), u).href); continue;
        }
        break;
      }
      if (!r.ok) throw new Error(r.status === 403 || r.status === 401 ? '這個網站不讓程式讀取，請直接把文章內容貼到下方' : `網站回應錯誤（HTTP ${r.status}）`);
      if (!/text\/html|application\/xhtml/i.test(r.headers.get('content-type') || '')) throw new Error('這個連結不是網頁文章');
      // 讀取（限制大小），依網頁宣告的編碼解碼（台灣部分網站用 Big5）
      const reader = r.body.getReader(), chunks = []; let size = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX_BYTES) { ctl.abort(); break; } chunks.push(value); }
      const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      const head = buf.subarray(0, 4096).toString('latin1');
      let cs = ((r.headers.get('content-type') || '').match(/charset=([\w-]+)/i)?.[1] || head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] || 'utf-8').toLowerCase();
      let html; try { html = new TextDecoder(cs).decode(buf); } catch { html = new TextDecoder('utf-8').decode(buf); }
      const a = extract(html);
      if (a.text.length < 60) throw new Error('讀不到文章內文（可能需要登入或是用程式產生的頁面），請直接把文章內容貼到下方');
      return json(200, { ok: true, url: u.href, ...a });
    } finally { clearTimeout(to); }
  } catch (e) {
    return json(422, { ok: false, error: e.name === 'AbortError' ? '讀取文章逾時，請直接把文章內容貼到下方' : e.message || '讀取文章失敗' });
  }
};
