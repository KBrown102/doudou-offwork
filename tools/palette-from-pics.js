/**
 * 用图鉴成品 PNG 反推珠色码的真实颜色：
 * 关卡 cubeData 决定格子形状，成品图是同一幅图的渲染结果。
 * 按"非空格子的包围盒"对齐两边，逐格取色投票，得到 code → RGB。
 *
 * 用法：node palette-from-pics.js
 * 输出：web/data/palette-pics.json + 控制台一致性报告
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const DECODED = path.join(ROOT, 'decoded');
const EXTRACT = path.join(ROOT, 'extract');

// ---------- 极简 PNG 解码（只处理本项目用到的 8bit RGB/RGBA、非隔行） ----------
function decodePNG(buf) {
  let pos = 8, w = 0, h = 0, bitDepth = 8, colorType = 0, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.slice(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) return null;
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!channels) return null;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const out = Buffer.alloc(w * h * channels);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.slice(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }
  return { w, h, channels, data: out };
}

function px(img, x, y) {
  const i = (y * img.w + x) * img.channels;
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.channels === 4 ? img.data[i + 3] : 255];
}

// ---------- 收集关卡与图片 ----------
const levels = [];
const pics = new Map();
function walk(dir, cb) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, cb); else cb(p, n);
  }
}
walk(DECODED, (p, n) => {
  if (!/^level\d+(_1)?\.json$/.test(n)) return;
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    const cube = typeof j.cubeData === 'string' ? JSON.parse(j.cubeData) : j.cubeData;
    if (Array.isArray(cube)) levels.push({ id: String(j.id), cube });
  } catch (e) { /* 忽略坏档 */ }
});
for (const d of fs.readdirSync(EXTRACT)) {
  if (!d.startsWith('res_prop')) continue;
  walk(path.join(EXTRACT, d), (p, n) => {
    if (n.endsWith('.png')) pics.set(n.replace('.png', ''), p);
  });
}

// ---------- 对齐取色 ----------
const votes = {};
let usedPics = 0, skipped = 0;
for (const lv of levels) {
  const picPath = pics.get(lv.id);
  if (!picPath) { skipped++; continue; }
  const img = decodePNG(fs.readFileSync(picPath));
  if (!img) { skipped++; continue; }
  // 关卡：非空包围盒
  let r0 = 1e9, r1 = -1, c0 = 1e9, c1 = -1;
  const rows = lv.cube.length, cols = lv.cube[0].length;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (lv.cube[r][c] === 7000) continue;
    if (r < r0) r0 = r; if (r > r1) r1 = r; if (c < c0) c0 = c; if (c > c1) c1 = c;
  }
  if (r1 < 0) continue;
  // 图：非透明包围盒
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  for (let y = 0; y < img.h; y += 2) for (let x = 0; x < img.w; x += 2) {
    const a = px(img, x, y)[3];
    if (a < 16) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) { skipped++; continue; }
  const gridRows = r1 - r0 + 1, gridCols = c1 - c0 + 1;
  const cellW = (x1 - x0 + 1) / gridCols, cellH = (y1 - y0 + 1) / gridRows;
  if (cellW < 2 || cellH < 2) { skipped++; continue; }
  usedPics++;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const code = lv.cube[r][c];
    if (code === 7000) continue;
    const cx = Math.round(x0 + (c - c0 + 0.5) * cellW);
    const cy = Math.round(y0 + (r - r0 + 0.5) * cellH);
    const [R, G, B, A] = px(img, cx, cy);
    if (A < 16) continue;
    const hex = '#' + [R, G, B].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    votes[code] = votes[code] || {};
    votes[code][hex] = (votes[code][hex] || 0) + 1;
  }
}

// ---------- 汇总与一致性 ----------
const out = {};
const report = [];
for (const [code, byHex] of Object.entries(votes)) {
  const sorted = Object.entries(byHex).sort((a, b) => b[1] - a[1]);
  const total = sorted.reduce((s, x) => s + x[1], 0);
  const [best, bestN] = sorted[0];
  out[code] = best;
  report.push({ code, hex: best, share: +(bestN / total).toFixed(2), colors: sorted.length, total });
}
report.sort((a, b) => b.total - a.total);
const solid = report.filter((x) => x.share >= 0.8);
console.log(`用上 ${usedPics} 张成品图，跳过 ${skipped} 关；解析出 ${report.length} 个珠色码`);
console.log(`主色占比 ≥80% 的码：${solid.length} 个`);
console.log(report.slice(0, 20).map((x) => `${x.code}=${x.hex}(${x.share},${x.colors}色)`).join('  '));

fs.mkdirSync(path.join(ROOT, 'web', 'data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'web', 'data', 'palette-pics.json'), JSON.stringify(out, null, 2));
fs.writeFileSync(path.join(ROOT, 'web', 'data', 'palette-report.json'), JSON.stringify(report, null, 2));
console.log('写入 web/data/palette-pics.json');
