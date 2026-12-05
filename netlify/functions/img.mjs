// /api/img：發布清單的圖片（手機選的圖片要讓發文電腦拿得到）。存在 Netlify Blobs，一張一筆。
// 存取規則與 /api/data 相同：有設定 ACCESS_CODE 時需帶 x-access-code。
import { getStore } from '@netlify/blobs';

const MAX = 2 * 1024 * 1024;   // 一張上限 2MB（前端會先縮到 1600px JPEG，通常 200–500KB）
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export default async (req) => {
  const code = process.env.ACCESS_CODE;
  if (code && req.headers.get('x-access-code') !== code) return json(401, { ok: false, error: '需要存取碼：請到「設定」填入存取碼' });
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^img_[A-Za-z0-9_-]{4,60}$/.test(id)) return json(400, { ok: false, error: '圖片編號錯誤' });
  const store = getStore({ name: 'shoopee-img', consistency: 'strong' });
  if (req.method === 'GET') {
    const data = await store.get(id, { type: 'text' });
    return data ? json(200, { ok: true, data }) : json(404, { ok: false, error: '找不到這張圖片' });
  }
  if (req.method === 'PUT') {
    const data = await req.text();
    if (data.length > MAX) return json(413, { ok: false, error: '圖片太大' });
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data)) return json(400, { ok: false, error: '圖片格式錯誤' });
    await store.set(id, data);
    return json(200, { ok: true });
  }
  if (req.method === 'DELETE') { await store.delete(id); return json(200, { ok: true }); }
  return json(405, { ok: false, error: 'Method not allowed' });
};
export const config = { path: '/api/img' };
