/**
 * 补小作品：钥匙扣 / 冰箱贴尺寸的迷你拼豆图。
 *
 * 原包 143 关的现实尺寸都在 17cm 以上（相框/桌面），没有能当钥匙扣、冰箱贴的小图。
 * 这里用字符网格手绘一批小图，颜色全部落到 Mard 291 的真实豆色上（Lab 最近邻）。
 *
 *   node tools/make-mini.js
 */
const fs = require('fs');
const path = require('path');

const WEB = path.join(__dirname, '..', 'web');
const MARD = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'palette-mard291.json'), 'utf8'));

const hex2rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function rgb2lab([R, G, B]) {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const r = f(R), g = f(G), b = f(B);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = (r * 0.2126 + g * 0.7152 + b * 0.0722);
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const fx = t(x), fy = t(y), fz = t(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// 想用的颜色 → 落到 Mard 291 里最近的一颗豆
const TARGET = {
  K: ['黑', '#1F1F1F'],
  W: ['白', '#FFFFFF'],
  M: ['米', '#F3E9CE'],
  R: ['红', '#D50E21'],
  O: ['橙', '#FF9D55'],
  Y: ['黄', '#FFD429'],
  L: ['浅黄', '#FEF9AE'],
  G: ['绿', '#34C75B'],
  T: ['深绿', '#137A3C'],
  B: ['蓝', '#1054C0'],
  C: ['青', '#33C3C3'],
  P: ['粉', '#FF97C3'],
  V: ['紫', '#A45EC7'],
  N: ['棕', '#8B5A2B'],
  S: ['灰', '#9AA0A6'],
  E: ['肤色', '#FFD9BC'],
};

const resolve = {};
let nextCode = 8001;
const extraPalette = {};
for (const [ch, [name, hex]] of Object.entries(TARGET)) {
  const lab = rgb2lab(hex2rgb(hex));
  let best = null, bd = Infinity;
  MARD.forEach((m) => { const d = dE(lab, rgb2lab(hex2rgb(m.hex))); if (d < bd) { bd = d; best = m; } });
  resolve[ch] = nextCode;
  extraPalette[nextCode] = best.hex;
  nextCode++;
}

// ---- 手绘小图（'.' = 空） ----
const ART = [
  {
    name: '钥匙扣·爱心', art: [
      '............',
      '..KKK..KKK..',
      '.KRRRKKRRRK.',
      'KRRRRRRRRRRK',
      'KRRRRRRRRRRK',
      'KRRRRRRRRRRK',
      '.KRRRRRRRRK.',
      '..KRRRRRRK..',
      '...KRRRRK...',
      '....KRRK....',
      '.....KK.....',
      '............',
    ],
  },
  {
    name: '钥匙扣·猫爪', art: [
      '............',
      '..KKK..KKK..',
      '.KPPPK KPPPK',
      'KPPPPK.KPPPPK',
      '.KKKK...KKKK',
      '............',
      '..KKKKKKKK..',
      '.KPPPPPPPPK.',
      'KPPPPPPPPPPK',
      'KPPPPPPPPPPK',
      '.KPPPPPPPPK.',
      '..KKKKKKKK..',
    ],
  },
  {
    name: '钥匙扣·星星', art: [
      '.....KK.....',
      '....KYYK....',
      '....KYYK....',
      'KKKKKYYKKKKK',
      'KYYYYYYYYYYK',
      '.KYYYYYYYYK.',
      '..KYYYYYYK..',
      '..KYYYYYYK..',
      '.KYYYKKYYYK.',
      '.KYYK..KYYK.',
      '.KKK....KKK.',
    ],
  },
  {
    name: '钥匙扣·小蘑菇', art: [
      '...KKKK...',
      '..KRRRRK..',
      '.KRWWRRRK.',
      'KRRRRRRRRK',
      'KRWRRRWWRK',
      '.KKKKKKKK.',
      '...KMMK...',
      '...KMMK...',
      '...KMMK...',
      '..KKMMKK..',
      '..KMMMMK..',
      '...KKKK...',
    ],
  },
  {
    name: '钥匙扣·豆豆人', art: [
      '....KKKK....',
      '..KKLLLLKK..',
      '.KLLLLLLLLK.',
      'KLLKLLLLKLLK',
      'KLLKLLLLKLLK',
      'KLLLLLLLLLLK',
      'KLLKKKKKKLLK',
      '.KLLLLLLLLK.',
      '..KKLLLLKK..',
      '....KKKK....',
    ],
  },
  {
    name: '钥匙扣·郁金香', art: [
      '...KK..KK...',
      '..KPPKKPPK..',
      '.KPPPPPPPPK.',
      '.KPPPPPPPPK.',
      '..KPPPPPPK..',
      '...KKPPKK...',
      '.....KG.....',
      '.....KG.....',
      '..KKKGKKK...',
      '.KGGKGGGK...',
      '..KKKGGK....',
      '.....KG.....',
    ],
  },
  {
    name: '钥匙扣·小鱼', art: [
      '............',
      '..KKKK......',
      '.KCCCCK..KK.',
      'KCCWCCCKKCCK',
      'KCCCCCCCKCCK',
      'KCCWCCCKKCCK',
      '.KCCCCK..KK.',
      '..KKKK......',
      '............',
    ],
  },
  {
    name: '钥匙扣·西瓜', art: [
      'KKKKKKKKKKKK',
      'KTTTTTTTTTTK',
      'KTGGGGGGGGTK',
      'KGRGRGRGRGRK',
      'KGRGRGRGRGRK',
      'KTGGGGGGGGTK',
      'KTTTTTTTTTTK',
      'KKKKKKKKKKKK',
    ],
  },
  {
    name: '钥匙扣·咖啡杯', art: [
      '...KKKKKK...',
      '..KWWWWWWK..',
      '..KWNNNNWK..',
      '..KWNNNNWKK.',
      '..KWNNNNWKWK',
      '..KWWWWWWKWK',
      '...KWWWWKKK.',
      '....KKKK....',
      '..KKKKKKKK..',
      '...KKKKKK...',
    ],
  },
  {
    name: '钥匙扣·仙人掌', art: [
      '....KK....',
      '...KGGK...',
      '..KGGGGK..',
      'K.KGGGGK.K',
      'KGKGGGGKGK',
      'KGKGGGGKGK',
      '.KKGGGGKK.',
      '..KGGGGK..',
      '..KGGGGK..',
      '.KKKKKKKK.',
      '.KOONNOOK.',
      '..KKKKKK..',
    ],
  },
  {
    name: '冰箱贴·小房子', art: [
      '..........KK..........',
      '.........KRRK.........',
      '........KRRRRK........',
      '.......KRRRRRRK.......',
      '......KRRRRRRRRK......',
      '.....KRRRRRRRRRRK.....',
      '....KKKKKKKKKKKKKK....',
      '....KMMMMMMMMMMMMK....',
      '....KMMBBKKBBMMMMK....',
      '....KMMBBKKBBMMMMK....',
      '....KMMMMMMMMMMMMK....',
      '....KMMMKKKKMMMMMK....',
      '....KMMMKNNKMMMMMK....',
      '....KMMMKNNKMMMMMK....',
      '....KMMMKKKKMMMMMK....',
      '....KMMMMMMMMMMMMK....',
      '....KKKKKKKKKKKKKK....',
      '.....KGGGGGGGGGGK.....',
      '.....KGKKKKKKKKGK.....',
      '.....KKKKKKKKKKKK.....',
    ],
  },
  {
    name: '冰箱贴·豆豆人全身', art: [
      '........KKKKKK........',
      '......KKLLLLLLKK......',
      '.....KLLLLLLLLLLK.....',
      '....KLLKKLLLLKKLLK....',
      '....KLLKKLLLLKKLLK....',
      '....KLLLLLLLLLLLLK....',
      '....KLLLKKKKKKLLLK....',
      '.....KLLLLLLLLLLK.....',
      '......KKLLLLLLKK......',
      '.....KKBBBBBBBBKK.....',
      '....KBBBBBBBBBBBBK....',
      '...KBBKBBBBBBBBKBBK...',
      '...KBBKBBBBBBBBKBBK...',
      '...KBBKBBBBBBBBKBBK...',
      '...KKKKBBBBBBBBKKKK...',
      '......KBBBBBBBBK......',
      '.....KBBKKKKKKBBK.....',
      '.....KBBK....KBBK.....',
      '.....KKKK....KKKK.....',
    ],
  },
];

const levels = ART.map((item, i) => {
  const cube = item.art.map((line) =>
    [...line].map((ch) => (ch === '.' || ch === ' ' ? 7000 : resolve[ch])),
  );
  return { id: `mini-${i + 1}`, name: item.name, cube };
});

fs.writeFileSync(path.join(WEB, 'data', 'mini-levels.json'), JSON.stringify(levels));

// 合并调色板
const palPath = path.join(WEB, 'data', 'palette.json');
const pal = JSON.parse(fs.readFileSync(palPath, 'utf8'));
Object.assign(pal, extraPalette);
fs.writeFileSync(palPath, JSON.stringify(pal));

console.log('迷你关：' + levels.length);
levels.forEach((l) => {
  let n = 0;
  l.cube.forEach((r) => r.forEach((c) => { if (c !== 7000) n++; }));
  console.log(`  ${l.name}  ${l.cube[0].length}×${l.cube.length}  ${n} 颗`);
});
console.log('新增色码：' + Object.keys(extraPalette).join(','));
