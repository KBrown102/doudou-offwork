/**
 * 从材质文件名导出珠色码 → HEX 调色板，并统计关卡用色覆盖率。
 * 用法：node palette.js <extract根目录> <decoded根目录> <输出 palette.json>
 */
const fs = require('fs');
const path = require('path');

const [extractRoot, decodedRoot, outFile] = process.argv.slice(2);
const palette = {};

function walk(dir, cb) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, cb); else cb(p, name);
  }
}

// 1) 材质文件名里取色板：Color_<组>_<珠色码>_<HEX>.lmat
walk(extractRoot, (p, name) => {
  const m = /^Color_\d+_(\d{3,5})_([0-9A-Fa-f]{6})\.lmat$/.exec(name);
  if (m) palette[m[1]] = '#' + m[2].toUpperCase();
});

// 2) 关卡里实际用到的码，检查覆盖
const used = {};
let levels = 0;
walk(decodedRoot, (p, name) => {
  if (!/^level\d+\.json$/.test(name)) return;
  let j;
  try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return; }
  levels++;
  for (const key of ['cubeData', 'cannon_order']) {
    let arr = j[key];
    if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { continue; } }
    if (!Array.isArray(arr)) continue;
    for (const row of arr) if (Array.isArray(row)) for (const v of row) used[v] = (used[v] || 0) + 1;
  }
});

const usedCodes = Object.keys(used).map(Number).sort((a, b) => a - b);
const missing = usedCodes.filter((c) => !palette[c]);
const meta = usedCodes.filter((c) => c < 7000 || c > 7100);

console.log(`材质里取到 ${Object.keys(palette).length} 个颜色，扫描关卡 ${levels} 个，用到 ${usedCodes.length} 个珠色码`);
console.log(`未匹配到 HEX 的码：${missing.join(', ') || '无'}`);
console.log(`非珠色域（<7000 或 >7100）的码：${meta.join(', ') || '无'}`);
console.log('样本：', usedCodes.slice(0, 12).map((c) => `${c}=${palette[c] || '?'}`).join('  '));

fs.writeFileSync(outFile, JSON.stringify(palette, null, 2));
console.log('写入', outFile);
