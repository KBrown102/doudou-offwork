/**
 * 从 .lmat 材质的 _BaseTint 提取珠色码 → HEX，生成 palette.json
 * 用法：node palette2.js <extract根目录> <输出 palette.json>
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const [root, outFile] = process.argv.slice(2);
const palette = {};
const detail = [];

function readText(p) {
  const b = fs.readFileSync(p);
  try { return zlib.brotliDecompressSync(b).toString('utf8'); } catch (e) {
    try { return b.toString('utf8'); } catch (e2) { return null; }
  }
}

function walk(dir) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.statSync(p);
    if (st.isDirectory()) { walk(p); continue; }
    if (!n.endsWith('.lmat')) continue;
    const m = /_(70\d{2})(?:_([0-9A-Fa-f]{6}))?\.lmat$/.exec(n);
    if (!m) continue;
    const code = m[1];
    // 文件名里直接带 HEX 的（Color_1013_7016_788BE4）以此为准；否则读材质的 _BaseTint
    if (m[2]) {
      const hexByName = '#' + m[2].toUpperCase();
      const isEditorName = /Color_Editor/.test(n);
      if (!palette[code] || (palette[code].editor && !isEditorName)) {
        palette[code] = { hex: hexByName, editor: isEditorName, src: path.basename(p) };
      }
      continue;
    }
    const txt = readText(p);
    if (!txt) continue;
    let j;
    try { j = JSON.parse(txt); } catch (e) { continue; }
    const vectors = (j.props && j.props.vectors) || [];
    const tint = vectors.find((v) => v.name === '_BaseTint');
    if (!tint || !tint.value) continue;
    const [r, g, b] = tint.value;
    const hex = '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
    // 同一色码以 Color_1013_ 正式材质优先（Editor 为编辑器色）
    const isEditor = /Color_Editor/.test(n);
    if (!palette[code] || (!isEditor && palette[code].editor)) {
      palette[code] = { hex, editor: isEditor, src: path.basename(p) };
    }
  }
}

walk(root);
for (const [code, v] of Object.entries(palette)) detail.push(`${code}=${v.hex}${v.editor ? '(editor)' : ''}`);

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, v.hex])), null, 2));
console.log(`色板 ${detail.length} 个：`);
console.log(detail.sort().join('  '));
