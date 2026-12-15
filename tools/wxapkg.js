/**
 * wxapkg PC 解密 + 解包
 * 用法：node wxapkg.js <输入目录或文件> <输出目录> <appid>
 *
 * PC 端微信的小游戏包以 "V1MMWX" 开头：
 *   key = PBKDF2(appid, "saltiest", 1000, 32, sha1)
 *   iv  = "the iv: 16 bytes"
 *   头部 1024 字节为 AES-256-CBC 密文（原文 1023 字节 + 1 字节 padding）
 *   其余字节与 appid 倒数第 2 个字符异或
 * 解密后是标准 wxapkg：0xBE + u32 info1 + u32 indexLen + u32 bodyLen + 0xED + u32 fileCount + 文件表
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAGIC = 'V1MMWX';
const IV = Buffer.from('the iv: 16 bytes', 'ascii');

function decrypt(buf, appid) {
  if (buf.slice(0, 6).toString('ascii') !== MAGIC) return buf;
  const key = crypto.pbkdf2Sync(appid, 'saltiest', 1000, 32, 'sha1');
  const headEnc = buf.slice(6, 6 + 1024);
  const d = crypto.createDecipheriv('aes-256-cbc', key, IV);
  d.setAutoPadding(false);
  const head = Buffer.concat([d.update(headEnc), d.final()]).slice(0, 1023);
  const xorKey = appid.length >= 2 ? appid.charCodeAt(appid.length - 2) : 0x66;
  const rest = buf.slice(6 + 1024);
  const x = Buffer.allocUnsafe(rest.length);
  for (let i = 0; i < rest.length; i++) x[i] = rest[i] ^ xorKey;
  return Buffer.concat([head, x]);
}

function unpack(buf, outDir) {
  const firstMark = buf[0];
  const info1 = buf.readUInt32BE(1);
  const indexLen = buf.readUInt32BE(5);
  const bodyLen = buf.readUInt32BE(9);
  const lastMark = buf[13];
  const count = buf.readUInt32BE(14);
  if (firstMark !== 0xbe || lastMark !== 0xed) {
    throw new Error(`不是有效 wxapkg（mark ${firstMark.toString(16)}/${lastMark.toString(16)}）`);
  }
  let p = 18;
  const files = [];
  for (let i = 0; i < count; i++) {
    const nameLen = buf.readUInt32BE(p); p += 4;
    const name = buf.slice(p, p + nameLen).toString('utf8'); p += nameLen;
    const off = buf.readUInt32BE(p); p += 4;
    const size = buf.readUInt32BE(p); p += 4;
    files.push({ name, off, size });
  }
  let total = 0, bad = 0;
  for (const f of files) {
    const rel = f.name.replace(/^\/+/, '');
    const target = path.join(outDir, rel);
    if (f.off + f.size > buf.length || f.off < 18) { bad++; continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf.slice(f.off, f.off + f.size));
    total += f.size;
  }
  return { count: files.length, bytes: total, bad, indexLen, bodyLen, info1 };
}

function walk(input, cb) {
  const st = fs.statSync(input);
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(input)) walk(path.join(input, name), cb);
  } else if (input.toLowerCase().endsWith('.wxapkg')) {
    cb(input);
  }
}

const [input, outRoot, appid] = process.argv.slice(2);
if (!input || !outRoot || !appid) {
  console.error('用法：node wxapkg.js <输入目录或文件> <输出目录> <appid>');
  process.exit(1);
}

const results = [];
walk(input, (file) => {
  const raw = fs.readFileSync(file);
  const dec = decrypt(raw, appid);
  const name = path.basename(file, '.wxapkg').replace(/^__|__$/g, '').replace(/^_|_$/g, '') || 'root';
  const outDir = path.join(outRoot, name);
  try {
    const r = unpack(dec, outDir);
    results.push({ file: path.basename(file), out: name, raw: raw.length, dec: dec.length, ...r });
  } catch (e) {
    results.push({ file: path.basename(file), out: name, error: String(e.message) });
  }
});

for (const r of results) {
  if (r.error) console.log(`FAIL ${r.file}: ${r.error}`);
  else console.log(`${r.file.padEnd(38)} -> ${r.out.padEnd(24)} 解密后 ${r.dec} 字节 | ${r.count} 个文件 / ${(r.bytes / 1024 / 1024).toFixed(2)} MB | 异常条目 ${r.bad}`);
}
