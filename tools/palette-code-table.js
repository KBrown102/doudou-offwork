const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const src = fs.readFileSync(path.join(root, 'extract', 'libs', 'libs', 'game.js'), 'utf8');
const re = /(7\d{3}):new Laya\.Vector4\(([-\d.,eE]+)\)/g;
const out = {};
let m, n = 0;
while ((m = re.exec(src))) {
  const code = Number(m[1]);
  const nums = m[2].split(',').map(Number);
  if (nums.length < 3) continue;
  const to255 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const hex = '#' + [to255(nums[0]), to255(nums[1]), to255(nums[2])]
    .map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join('');
  out[code] = hex;
  n++;
}
fs.writeFileSync(path.join(root, 'web', 'data', 'palette-table.json'), JSON.stringify(out, null, 0));
const keys = Object.keys(out).map(Number).sort((a, b) => a - b);
console.log('提取到', n, '个码，范围', keys[0], '~', keys[keys.length - 1]);
const sample = keys.slice(0, 12).map((k) => k + '=' + out[k]).join(' ');
console.log('样例:', sample);