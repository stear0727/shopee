// 部署時執行：把 extension/ 打包成 public/tomatopick-threads.zip，並寫出 public/ext.json（最新版本號），讓網站提供下載與檢查更新。
// 不用額外套件：自己寫 zip 格式（deflate 壓縮）。
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const SRC = 'extension', DIR = 'tomatopick-threads';
const files = [];
(function walk(d) { for (const n of readdirSync(d).sort()) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } })(SRC);

const T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
const parts = [], cen = []; let off = 0;
for (const f of files) {
  const name = Buffer.from(`${DIR}/${relative(SRC, f).split('\\').join('/')}`, 'utf8');
  const raw = readFileSync(f), comp = deflateRawSync(raw, { level: 9 }), crc = crc32(raw);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
  h.writeUInt16LE(dt, 10); h.writeUInt16LE(dd, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(raw.length, 22);
  h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
  parts.push(h, name, comp);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
  c.writeUInt16LE(dt, 12); c.writeUInt16LE(dd, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(raw.length, 24);
  c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
  cen.push(c, name);
  off += h.length + name.length + comp.length;
}
const cd = Buffer.concat(cen), e = Buffer.alloc(22);
e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
writeFileSync('public/tomatopick-threads.zip', Buffer.concat([...parts, cd, e]));
const version = JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8')).version;
writeFileSync('public/ext.json', JSON.stringify({ version }));
console.log(`extension ${version}: ${files.length} files → public/tomatopick-threads.zip`);
