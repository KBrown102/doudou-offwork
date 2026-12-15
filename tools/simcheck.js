/**
 * 无浏览器自检：把 web/game.js 拉进假的 DOM 里跑快进模拟，
 * 逐关验证"拆得干净"（车队总载客量 = 板上珠子数），避免出现死局。
 *
 *   node tools/simcheck.js            默认检查全部 143 关
 *   node tools/simcheck.js 1 10       只查 1~10 关
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WEB = path.join(__dirname, '..', 'web');
const readJSON = (name) => JSON.parse(fs.readFileSync(path.join(WEB, 'data', name), 'utf8'));

const MINI = fs.existsSync(path.join(WEB, 'data', 'mini-levels.json'))
  ? JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'mini-levels.json'), 'utf8'))
  : [];
const LEVELS = [...MINI, ...readJSON('levels.json')];
const PALETTE = readJSON('palette.json');
const COLLECTION = [];

const code = fs.readFileSync(path.join(WEB, 'game.js'), 'utf8');

function makeCtxStub() {
  const target = {};
  const gradient = () => ({ addColorStop() {} });
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'canvas') return { width: 0, height: 0 };
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return gradient;
      if (k === 'measureText') return () => ({ width: 24 });
      if (k === 'getImageData') return () => ({ data: [] });
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function makeEl(id) {
  const el = {
    id,
    style: {},
    dataset: {},
    textContent: '',
    innerHTML: '',
    width: 0,
    height: 0,
    clientWidth: 300,
    clientHeight: 300,
    classList: { add() {}, remove() {}, contains: () => false },
    appendChild() {},
    addEventListener() {},
    getContext: () => makeCtxStub(),
  };
  return el;
}

function runLevel(lvIndex, seconds) {
  const els = {};
  const document = {
    title: '',
    getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
    addEventListener() {},
    createElement() { return makeEl('tmp'); },
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document,
    window: { innerWidth: 780, innerHeight: 1400, devicePixelRatio: 1, addEventListener() {} },
    location: { search: `?lv=${lvIndex + 1}&sim=${seconds}` },
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0,
    setTimeout: (fn) => 0,
    clearTimeout: () => {},
    Audio: class { play() { return Promise.resolve(); } cloneNode() { return new Audio(); } },
    fetch: (url) => {
      const name = String(url).split('/').pop();
      const data = name === 'levels.json' ? LEVELS : name === 'palette.json' ? PALETTE : COLLECTION;
      return Promise.resolve({ json: () => Promise.resolve(data) });
    },
    Math, Date, JSON, Object, Array, Number, String, Boolean, Promise, Set, Map, Error,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'game.js' });
  return new Promise((resolve) => {
    // boot 里有 await，等几轮微任务
    let n = 0;
    const tick = () => {
      if (document.title || n++ > 40) return resolve({ title: document.title || 'NO_TITLE', detail: document.__simDetail });
      setTimeout(tick, 5);
    };
    setTimeout(tick, 5);
  });
}

(async () => {
  const from = Number(process.argv[2] || 1);
  const to = Number(process.argv[3] || LEVELS.length);
  const bad = [];
  let ok = 0;
  for (let i = from; i <= to; i++) {
    const r = await runLevel(i - 1, 400);
    if (/win/.test(r.title)) ok++;
    else bad.push(r.title + '\n    ' + JSON.stringify(r.detail));
  }
  console.log(`检查 ${to - from + 1} 关：通关 ${ok}，异常 ${bad.length}`);
  if (bad.length) {
    console.log('异常清单：');
    bad.forEach((b) => console.log('  ' + b));
    process.exitCode = 1;
  }
})();
