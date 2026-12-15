/**
 * 把 extract 下被 brotli 压过的 .json / .atlas 还原成明文，输出到 decoded/ 镜像目录。
 * 用法：node dejson.js <extract 根目录> <输出目录>
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const [srcRoot, outRoot] = process.argv.slice(2);
if (!srcRoot || !outRoot) { console.error('用法：node dejson.js <extract根目录> <输出目录>'); process.exit(1); }

let ok = 0, skip = 0, fail = 0;
const failList = [];

function tryDecode(buf) {
  // 已经可读的 JSON 原样返回
  const head = buf.slice(0, 1).toString();
  if (head === '{' || head === '[') return buf;
  try { return zlib.brotliDecompressSync(buf); } catch (e) { return null; }
}

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) { walk(p); continue; }
    const ext = path.extname(name).toLowerCase();
    if (ext !== '.json' && ext !== '.atlas') continue;
    const rel = path.relative(srcRoot, p);
    const buf = fs.readFileSync(p);
    const out = tryDecode(buf);
    if (!out) { fail++; failList.push(rel); continue; }
    if (out === buf) { skip++; continue; }
    const dest = path.join(outRoot, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, out);
    ok++;
  }
}
walk(srcRoot);
console.log(`还原 ${ok} 个，本来就是明文 ${skip} 个，失败 ${fail} 个`);
if (failList.length) console.log('失败：', failList.slice(0, 10));
