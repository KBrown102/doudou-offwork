// 关卡去噪：把原图里面积很小的碎色块并到邻接最多的颜色，保留造型、去掉噪点
// 输出 web/data/levels-clean.json 与统计报告，原 levels.json 不动
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web', 'data');
const EMPTY = 7000;
const MIN_BLOCK = 4; // 小于这么多颗的连通块视为噪点

const levels = JSON.parse(fs.readFileSync(path.join(WEB, 'levels.json'), 'utf8'));

function blocksOf(cube) {
  const h = cube.length, w = cube[0].length;
  const seen = new Uint8Array(h * w);
  const out = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      if (seen[r * w + c] || cube[r][c] === EMPTY) continue;
      const color = cube[r][c];
      const stack = [[r, c]];
      const cells = [];
      seen[r * w + c] = 1;
      while (stack.length) {
        const [y, x] = stack.pop();
        cells.push([y, x]);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = y + dy, nx = x + dx;
            if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue;
            if (seen[ny * w + nx]) continue;
            if (cube[ny][nx] !== color) continue;
            seen[ny * w + nx] = 1;
            stack.push([ny, nx]);
          }
        }
      }
      out.push({ color, cells });
    }
  }
  return out;
}

function cleanOnce(cube) {
  const h = cube.length, w = cube[0].length;
  const next = cube.map((row) => row.slice());
  let changed = 0;
  for (const b of blocksOf(cube)) {
    if (b.cells.length >= MIN_BLOCK) continue;
    // 找这块周边出现最多的外部颜色
    const vote = new Map();
    for (const [y, x] of b.cells) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ny = y + dy, nx = x + dx;
          if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue;
          const v = cube[ny][nx];
          if (v === b.color) continue;
          vote.set(v, (vote.get(v) || 0) + 1);
        }
      }
    }
    if (!vote.size) continue;
    let best = null, bestN = -1;
    for (const [v, n] of vote) {
      // 空板不是颜色，别把豆子并到空里
      const weight = v === EMPTY ? n * 0.35 : n;
      if (weight > bestN) { bestN = weight; best = v; }
    }
    if (best === null || best === EMPTY) continue;
    for (const [y, x] of b.cells) next[y][x] = best;
    changed += b.cells.length;
  }
  return { cube: next, changed };
}

// 第二遍：整色合并。总面积太小的颜色（碎花、噪色）整色并到邻接最多的主色
function mergeMinorColors(cube, minShare, minBeads) {
  const h = cube.length, w = cube[0].length;
  const counts = new Map();
  let total = 0;
  for (const row of cube) for (const v of row) if (v !== EMPTY) { counts.set(v, (counts.get(v) || 0) + 1); total++; }
  const limit = Math.max(minBeads, Math.round(total * minShare));
  const keep = new Set();
  for (const [v, n] of counts) if (n >= limit) keep.add(v);
  if (!keep.size) return { cube, changed: 0 };

  const next = cube.map((row) => row.slice());
  let changed = 0;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const v = cube[r][c];
      if (v === EMPTY || keep.has(v)) continue;
      const vote = new Map();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ny = r + dy, nx = c + dx;
          if (ny < 0 || nx < 0 || ny >= h || nx >= w) continue;
          const nb = cube[ny][nx];
          if (nb === v || nb === EMPTY || !keep.has(nb)) continue;
          vote.set(nb, (vote.get(nb) || 0) + 1);
        }
      }
      if (!vote.size) continue;
      let best = null, bestN = -1;
      for (const [k, n] of vote) if (n > bestN) { bestN = n; best = k; }
      next[r][c] = best;
      changed++;
    }
  }
  return { cube: next, changed };
}

function countColors(cube) {
  const s = new Set();
  let n = 0;
  for (const row of cube) for (const v of row) if (v !== EMPTY) { s.add(v); n++; }
  return { colors: s.size, beads: n };
}

const report = [];
const out = levels.map((l, i) => {
  let cube = l.cube;
  const before = countColors(cube);
  let rounds = 0;
  for (let k = 0; k < 3; k++) {
    const res = cleanOnce(cube);
    cube = res.cube;
    rounds++;
    if (!res.changed) break;
  }
  // 颜色数超过 10 的关，把细碎颜色并掉（面积占比 1.2% 以下）
  if (countColors(cube).colors > 10) {
    for (let k = 0; k < 3; k++) {
      const res = mergeMinorColors(cube, 0.012, 10);
      cube = res.cube;
      if (!res.changed) break;
    }
  }
  const after = countColors(cube);
  report.push({ day: i + 13, before, after });
  return { ...l, cube };
});

fs.writeFileSync(path.join(WEB, 'levels-clean.json'), JSON.stringify(out));
fs.writeFileSync(path.join(WEB, 'levels-clean-report.json'), JSON.stringify(report, null, 1));

const avg = (f) => (report.reduce((a, r) => a + f(r), 0) / report.length).toFixed(1);
console.log('关卡数', report.length);
console.log('平均色数', avg((r) => r.before.colors), '→', avg((r) => r.after.colors));
console.log('总色数', report.reduce((a, r) => a + r.before.colors, 0), '→', report.reduce((a, r) => a + r.after.colors, 0));
const top = report.slice().sort((a, b) => b.before.colors - a.before.colors).slice(0, 5);
console.log('最花的几关：');
top.forEach((r) => console.log(`  第${r.day}天  ${r.before.colors}色 → ${r.after.colors}色  ${r.before.beads}颗`));
