/**
 * 把 decoded/ 里的关卡与图鉴整理成 web 可直接用的数据：
 *  - data/levels.json   每关：拼豆格（34×34 珠色码）、车辆颜色、车辆载客数
 *  - data/palette.json  珠色码 → 真实 HEX（材质名 + 图鉴 RGB 双重来源）
 *  - data/collection.json 图鉴：每件作品的格子 RGB
 *  - audio/             音效
 *
 * 用法：node build-assets.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DECODED = path.join(ROOT, 'decoded');
const EXTRACT = path.join(ROOT, 'extract');
const OUT = path.join(ROOT, 'web');

const levels = [];
const lcList = [];

function walk(dir, cb) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, cb); else cb(p, n);
  }
}

function parseMaybe(v) {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string') return null;
  try { const r = JSON.parse(v); return Array.isArray(r) ? r : null; } catch (e) { return null; }
}

// 1) 关卡
walk(DECODED, (p, n) => {
  if (!/^level\d+(_1)?\.json$/.test(n)) return;
  let j;
  try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return; }
  const cube = parseMaybe(j.cubeData);
  const cannon = parseMaybe(j.cannon_order);
  const bullet = parseMaybe(j.bullet_order);
  if (!cube || !cannon || !bullet || !cube.length) return;
  if (bullet.length < cannon.length) return;
  levels.push({
    id: j.id,
    file: path.relative(DECODED, p).replace(/\\/g, '/'),
    cols: j.cols || cannon.length,
    cube,
    cars: cannon.map((row, r) => row.map((color, c) => ({ color, need: bullet[r][c] }))),
    extra: {
      question: parseMaybe(j.prop_question),
      connect: parseMaybe(j.connect_list),
      gate: parseMaybe(j.Gate), key: parseMaybe(j.Key),
      egg: parseMaybe(j.EggBox), ice: parseMaybe(j.IceBox),
      spawner: parseMaybe(j.Spawner), iceCannon: parseMaybe(j.IceCannon),
    },
  });
});

// 2) 图鉴（每件作品每颗珠子的 RGB）
walk(DECODED, (p, n) => {
  if (!/^lc_\d+\.json$/.test(n)) return;
  let j;
  try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return; }
  if (!Array.isArray(j.s)) return;
  lcList.push({ file: n, cell: Math.round(j.r), cells: j.s });
});

// 3) 用"归一化形状完全一致"的图鉴反推珠色码 → RGB
const normalize = (cells) => {
  const rs = cells.map((x) => x[0]), cs = cells.map((x) => x[1]);
  const r0 = Math.min(...rs), c0 = Math.min(...cs);
  return cells.map((x) => `${x[0] - r0},${x[1] - c0}`).sort().join(';');
};
const lcByShape = new Map();
for (const lc of lcList) {
  const shape = normalize(lc.cells.map((x) => x.p));
  if (!lcByShape.has(shape)) lcByShape.set(shape, lc);
}
const votes = {};
let matchedLevels = 0;
for (const lv of levels) {
  const occ = [];
  for (let r = 0; r < lv.cube.length; r++) {
    for (let c = 0; c < lv.cube[r].length; c++) {
      if (lv.cube[r][c] !== 7000) occ.push([r, c]);
    }
  }
  const lc = lcByShape.get(normalize(occ));
  if (!lc) continue;
  matchedLevels++;
  for (const cell of lc.cells) {
    const [r, c] = cell.p;
    const code = lv.cube[r] && lv.cube[r][c];
    if (!code) continue;
    const hex = '#' + cell.c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    votes[code] = votes[code] || {};
    votes[code][hex] = (votes[code][hex] || 0) + 1;
  }
}

// 4) 合并材质色板（官方 HEX），其余珠色码按顺序套用一套统一拼豆色，保证画面不花
const PALETTE_SRC = path.join(OUT, 'data', 'palette-materials.json');
const materialPalette = fs.existsSync(PALETTE_SRC) ? JSON.parse(fs.readFileSync(PALETTE_SRC, 'utf8')) : {};
// 代码里 70xx:new Laya.Vector4(r,g,b,a) 就是官方色表，优先级最高
const TABLE_SRC = path.join(OUT, 'data', 'palette-table.json');
const tablePalette = fs.existsSync(TABLE_SRC) ? JSON.parse(fs.readFileSync(TABLE_SRC, 'utf8')) : {};
const BEADS = [
  '#F4F4F4', '#D9D9D9', '#BDBDBD', '#8C8C8C', '#4A4A4A', '#1F1F1F',
  '#FFE0E0', '#FFB3B3', '#FF7B7B', '#F2453D', '#C31B25', '#8E0E1B',
  '#FFE8C7', '#FFC98A', '#FFA845', '#F27A1F', '#C25A10', '#8B3D05',
  '#FFF6B0', '#FFE45C', '#FFD32B', '#E5B900', '#B38F00', '#7A6100',
  '#DFF7C4', '#B6EE8E', '#7FD94C', '#3FAE22', '#2A7D18', '#15520F',
  '#CFF3EF', '#9EE7E1', '#5BD3CB', '#22ABA4', '#127D79', '#0A4F4D',
  '#D8ECFF', '#A8D6FF', '#6FB6F5', '#2E86E0', '#1D5FA8', '#123E6F',
  '#E6DEFF', '#C4B2F7', '#9B7FF0', '#6E4CD6', '#4A2FA8', '#2E1C72',
];
const finalPalette = { 7000: null };
const sources = { table: 0, material: 0, beads: 0 };
const allCodes = new Set(Object.keys(materialPalette));
for (const lv of levels) for (const row of lv.cube) for (const code of row) if (code !== 7000) allCodes.add(String(code));
for (const code of [...allCodes].sort((a, b) => a - b)) {
  if (tablePalette[code]) { finalPalette[code] = tablePalette[code]; sources.table++; }
  else if (materialPalette[code]) { finalPalette[code] = materialPalette[code]; sources.material++; }
  else { finalPalette[code] = BEADS[((Number(code) - 7000) * 11) % BEADS.length]; sources.beads++; }
}
console.log('色板来源：代码色表', sources.table, '/ 材质', sources.material, '/ 兜底', sources.beads);

fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'data', 'palette.json'), JSON.stringify(finalPalette, null, 2));
fs.writeFileSync(path.join(OUT, 'data', 'levels.json'), JSON.stringify(levels));
fs.writeFileSync(path.join(OUT, 'data', 'collection.json'), JSON.stringify(lcList));

// 5) 音效
const audioOut = path.join(OUT, 'audio');
fs.mkdirSync(audioOut, { recursive: true });
for (const f of fs.readdirSync(path.join(EXTRACT, 'res_sounds', 'res', 'sounds'))) {
  if (!f.endsWith('.mp3')) continue;
  fs.copyFileSync(path.join(EXTRACT, 'res_sounds', 'res', 'sounds', f), path.join(audioOut, f));
}

console.log(`关卡 ${levels.length} 个，图鉴 ${lcList.length} 件，形状匹配上 ${matchedLevels} 关`);
console.log(`色板 ${Object.keys(finalPalette).length - 1} 色（材质 ${sources.material} / 图鉴投票 ${sources.vote} / 兜底灰 ${sources.fallback}）`);
const sample = Object.entries(finalPalette).filter(([k]) => k !== '7000').slice(0, 10).map(([k, v]) => `${k}=${v}`);
console.log('样本：' + sample.join('  '));
