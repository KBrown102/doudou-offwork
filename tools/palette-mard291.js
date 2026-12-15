/**
 * 用 Mard 291 真实豆色重建色板。
 *
 * 原包的关卡用的是"数字化过的拼豆色"（7000-7172，95 个实用码），比实体豆艳一档。
 * 这里把每个码一对一映射到 Mard 291 里最近的一颗豆（全局贪心，禁止两个码抢同一颗豆），
 * 输出真实豆号 + 真实色值，之后所有渲染都用 Mard 色。
 *
 *   node tools/palette-mard291.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const BEADS = 'E:/WorkSpeace/WorkSpeace_DSHarness/perler-bead-generator/palettes.js';

// --- 1. 读 Mard 291 ---
const src = fs.readFileSync(BEADS, 'utf8');
const win = {};
new Function('window', src)(win);
const MARD = win.PALETTE_DEFS['mard291'].colors.map((c) => ({
  code: c.code,
  hex: c.hex.toUpperCase(),
  rgb: [parseInt(c.hex.slice(1, 3), 16), parseInt(c.hex.slice(3, 5), 16), parseInt(c.hex.slice(5, 7), 16)],
}));

// --- 2. 原包 117 码色表 ---
const table = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'palette-table.json'), 'utf8'));
const hex2rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
// 用 Lab（CIE76）比 RGB 更接近人眼，暗色不会去抢亮色的坑
function rgb2lab([R, G, B]) {
  const f = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const r = f(R), g = f(G), b = f(B);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.0;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const fx = t(x), fy = t(y), fz = t(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

// --- 3. 只处理关卡实际用到的码 ---
const levels = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'levels.json'), 'utf8'));
const used = new Set();
levels.forEach((lv) => lv.cube.forEach((row) => row.forEach((c) => { if (c !== 7000) used.add(c); })));
const codes = [...used].sort((a, b) => a - b);
const srcHex = {};
codes.forEach((c) => { srcHex[c] = table[String(c)] || table[c]; });

// --- 4. 全局贪心一对一分配 ---
const pairs = [];
codes.forEach((code) => {
  const lab = rgb2lab(hex2rgb(srcHex[code]));
  MARD.forEach((m, mi) => pairs.push({ code, mi, d: dist(lab, rgb2lab(m.rgb)) }));
});
pairs.sort((a, b) => a.d - b.d);
const takenColor = new Set();
const takenMard = new Set();
const assign = {};
for (const p of pairs) {
  if (assign[p.code] !== undefined) continue;
  if (takenMard.has(p.mi)) continue;
  assign[p.code] = p;
  takenMard.add(p.mi);
  takenColor.add(p.code);
}

// --- 5. 输出 ---
const palette = {};
const map = {};
let sum = 0, max = 0, maxCode = null, exact = 0;
codes.forEach((code) => {
  const a = assign[code];
  const m = MARD[a.mi];
  palette[code] = m.hex;
  map[code] = { mard: m.code, hex: m.hex, dist: Math.round(a.d * 10) / 10, from: srcHex[code] };
  sum += a.d;
  if (a.d > max) { max = a.d; maxCode = code; }
  if (a.d <= 12) exact++;
});

fs.writeFileSync(path.join(WEB, 'data', 'palette.json'), JSON.stringify(palette, null, 0));
fs.writeFileSync(path.join(WEB, 'data', 'bead-mard-map.json'), JSON.stringify(map, null, 1));
fs.writeFileSync(path.join(WEB, 'data', 'palette-mard291.json'), JSON.stringify(MARD.map((m) => ({ code: m.code, hex: m.hex })), null, 0));

const report = {
  brand: 'Mard 291',
  totalMardColors: MARD.length,
  mappedCodes: codes.length,
  exactWithin12: exact,
  avgDist: Math.round(sum / codes.length * 10) / 10,
  maxDist: Math.round(max * 10) / 10,
  maxCode,
  worst: Object.entries(map).map(([k, v]) => ({ code: +k, ...v })).sort((a, b) => b.dist - a.dist).slice(0, 12),
};
fs.writeFileSync(path.join(WEB, 'data', 'palette-report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
