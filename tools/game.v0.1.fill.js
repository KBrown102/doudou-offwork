/**
 * 《挪了个啥》资源复刻 · 玩法原型 v0.1
 * ------------------------------------------------------------------
 * 资源全部来自原包（wxapkg → brotli 解包 → decoded）：
 *   · 拼豆板形状：level*.json 的 cubeData（34×34 珠色码）
 *   · 车队：cannon_order（颜色码）+ bullet_order（车上数字 / 载客数）
 *   · 色板：材质文件名 & _BaseTint（palette.json），未覆盖的码套统一拼豆色
 *   · 音效：res_sounds 里的原生 mp3
 *
 * 玩法按实机画面 + 代码里的字段名（小人快上车 / 车位 / 载客 / 拼豆）还原：
 *   点击车队里的车 → 驶入空车位 → 对应颜色的小人走向它上车 → 数字减到 0 车开走
 *   → 拼豆板点亮对应颜色的珠子；小人堆积到上限则失败，拼豆图填满则通关。
 * 规则参数集中在 CFG，方便直接改。
 */
(() => {
  'use strict';

  const CFG = {
    slots: 5,              // 车位数
    walkerInterval: 0.5,   // 小人出现间隔（秒）
    spawnBatch: 1,         // 每次出现几个小人
    walkerSpeed: 190,      // 小人移动速度（逻辑像素/秒）
    waitLimit: 10,         // 等待区上限，满了算失败
    needScale: 0.25,       // 车上数字缩放（源数据 8~43，直接照搬会太慢）
    needMin: 3,
    boardCell: 17,         // 拼豆格尺寸
    queueVisible: 8,       // 车队一次显示几辆
    preFillRatio: 0,       // 开局已填的拼豆比例（0 = 空板）
  };

  const W = 720, H = 1280;
  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const bookCanvas = document.getElementById('bookCanvas');

  // ---------- 数据 ----------
  let PALETTE = {}, LEVELS = [], COLLECTION = [];
  let level = null, levelIndex = 0;

  // ---------- 运行时状态 ----------
  const S = {
    cells: [],           // 珠色码，7000 = 空
    filled: [],          // 是否已点亮
    colorQueue: {},      // 颜色码 → 待填格子列表
    totalBeads: 0,
    doneBeads: 0,
    queue: [],           // 队列车
    slots: [],           // 车位（null 或车）
    walkers: [],         // 正在走的小人
    waiting: [],         // 等待区
    spawnTimer: 0,
    speed: 1,
    status: 'play',      // play | win | lose
    scroll: 0,
    t: 0,
  };

  const el = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- 布局 ----------
  const L = {
    boardTop: 118,
    boardSize: CFG.boardCell * 34,
    get boardLeft() { return (W - this.boardSize) / 2; },
    slotTop: 762,
    slotW: 118, slotH: 104, slotGap: 12,
    laneTop: 892,
    queueTop: 1000, queueH: 104,
    carSize: 76,
  };
  L.slotLeft = (W - (CFG.slots * L.slotW + (CFG.slots - 1) * L.slotGap)) / 2;

  // ---------- 适配 ----------
  function fit() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const scale = Math.min(window.innerHeight / H, window.innerWidth / W);
    canvas.style.width = W * scale + 'px';
    canvas.style.height = H * scale + 'px';
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', fit);

  // ---------- 音效 ----------
  const audioCache = {};
  function sfx(name, vol = 0.5) {
    try {
      const a = audioCache[name] || (audioCache[name] = new Audio('audio/' + name + '.mp3'));
      const node = a.cloneNode();
      node.volume = vol;
      node.play().catch(() => {});
    } catch (e) { /* 静音环境忽略 */ }
  }

  // ---------- 关卡装载 ----------
  function loadLevel(idx) {
    levelIndex = clamp(idx, 0, LEVELS.length - 1);
    level = LEVELS[levelIndex];

    S.cells = level.cube;
    S.filled = level.cube.map((row) => row.map(() => false));
    S.colorQueue = {};
    S.totalBeads = 0;
    S.doneBeads = 0;

    // 每种颜色待填的格子（自下而上，填起来更像在"拼"）
    for (let r = level.cube.length - 1; r >= 0; r--) {
      for (let c = 0; c < level.cube[r].length; c++) {
        const code = level.cube[r][c];
        if (code === 7000) continue;
        S.totalBeads++;
        (S.colorQueue[code] = S.colorQueue[code] || []).push([r, c]);
      }
    }
    // 开局预填（默认 0）
    const pre = Math.floor(S.totalBeads * CFG.preFillRatio);
    if (pre > 0) {
      Object.values(S.colorQueue).flat().slice(0, pre).forEach(([r, c]) => fillCell(r, c));
    }

    // 车队：cannon_order 每行一条车道，bullet_order 是车上数字
    S.queue = [];
    level.cars.forEach((row, lane) => row.forEach((car, col) => {
      const need = Math.max(CFG.needMin, Math.round(car.need * CFG.needScale));
      S.queue.push({ color: car.color, need, need0: car.need, needScaled: need, lane, col });
    }));

    S.slots = new Array(CFG.slots).fill(null);
    S.beadsPerCar = Math.max(1, Math.ceil(S.totalBeads / Math.max(1, S.queue.length)));
    S.walkers = [];
    S.waiting = [];
    S.spawnTimer = 0;
    S.scroll = 0;
    S.status = 'play';
    el('lvNum').textContent = levelIndex + 1;
    hidePanel('panelEnd');
    updateHud();
  }

  function fillCell(r, c) {
    if (S.filled[r][c]) return false;
    S.filled[r][c] = true;
    S.doneBeads++;
    return true;
  }

  function fillBeads(code, n) {
    const list = S.colorQueue[code] || [];
    let filled = 0;
    while (list.length && filled < n) {
      const [r, c] = list.shift();
      if (fillCell(r, c)) filled++;
    }
    return filled;
  }

  // 某色珠子已经被点完，剩余份额补给别的颜色，保证拼豆图能拼满
  function fillAny(n) {
    let filled = 0;
    while (filled < n) {
      let best = null;
      for (const [code, list] of Object.entries(S.colorQueue)) {
        if (list.length && (!best || list.length > S.colorQueue[best].length)) best = code;
      }
      if (best === null) break;
      const [r, c] = S.colorQueue[best].shift();
      if (fillCell(r, c)) filled++;
    }
    return filled;
  }

  // ---------- 交互 ----------
  function carAt(x, y) {
    const start = L.queueTop, size = L.carSize, gap = 10;
    if (y < start || y > start + size) return -1;
    const left = 40 - S.scroll;
    const i = Math.floor((x - left) / (size + gap));
    if (i < 0 || i >= Math.min(CFG.queueVisible + 2, S.queue.length)) return -1;
    const bx = left + i * (size + gap);
    if (x < bx || x > bx + size) return -1;
    return i;
  }

  function slotAt(x, y) {
    if (y < L.slotTop || y > L.slotTop + L.slotH) return -1;
    const i = Math.floor((x - L.slotLeft) / (L.slotW + L.slotGap));
    const bx = L.slotLeft + i * (L.slotW + L.slotGap);
    if (i < 0 || i >= CFG.slots || x < bx || x > bx + L.slotW) return -1;
    return i;
  }

  function tapCar(i) {
    if (S.status !== 'play') return;
    const car = S.queue[i];
    if (!car) return;
    const free = S.slots.findIndex((s) => s === null);
    if (free < 0) { toast('车位已满，先让车走掉一辆'); return; }
    S.queue.splice(i, 1);
    S.slots[free] = car;
    sfx('click', 0.4);
    // 等待区里颜色对得上的人，重新上路去上这辆车
    for (let k = S.waiting.length - 1; k >= 0; k--) {
      if (S.waiting[k] === car.color && S.walkers.length < 6) {
        S.walkers.push({ color: S.waiting[k], x: 150, boarded: false });
        S.waiting.splice(k, 1);
      }
    }
    updateHud();
  }

  function tapSlot(i) {
    if (S.status !== 'play') return;
    const car = S.slots[i];
    if (!car) return;
    S.slots[i] = null;
    S.queue.unshift(car);        // 撤回队首
    sfx('click', 0.35);
    updateHud();
  }

  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * W;
    const y = (e.clientY - rect.top) / rect.height * H;
    const si = slotAt(x, y);
    if (si >= 0) { tapSlot(si); return; }
    const ci = carAt(x, y);
    if (ci >= 0) { tapCar(ci); return; }
  });

  canvas.addEventListener('wheel', (e) => {
    const maxScroll = Math.max(0, S.queue.length * (L.carSize + 10) - (W - 80));
    S.scroll = clamp(S.scroll + e.deltaY, 0, maxScroll);
    e.preventDefault();
  }, { passive: false });

  // ---------- 小人逻辑 ----------
  function pickWalkerColor() {
    const inSlot = S.slots.filter((c) => c && c.need > 0).map((c) => c.color);
    if (inSlot.length) return inSlot[Math.floor(Math.random() * inSlot.length)];
    if (S.queue.length) return S.queue[0].color;
    return null;
  }

  function spawnWalker() {
    // 需求驱动：车位上的空位不够就先不刷人，避免无意义的堆积
    const demand = S.slots.reduce((n, c) => n + (c ? Math.max(0, c.need) : 0), 0);
    const pending = S.walkers.length + S.waiting.length;
    if (demand - pending <= 0) return;
    const color = pickWalkerColor();
    if (color === null) return;
    S.walkers.push({ color, x: W + 30, boarded: false });
  }

  function nearestSlot(color) {
    let best = -1, bestNeed = 0;
    S.slots.forEach((car, i) => {
      if (!car || car.color !== color || car.need <= 0) return;
      if (car.need > bestNeed) { bestNeed = car.need; best = i; }
    });
    return best;
  }

  function updateWalkers(dt) {
    for (let i = S.walkers.length - 1; i >= 0; i--) {
      const w = S.walkers[i];
      const target = nearestSlot(w.color);
      if (target >= 0) {
        const tx = L.slotLeft + target * (L.slotW + L.slotGap) + L.slotW / 2;
        const dir = Math.sign(tx - w.x);
        w.x += dir * CFG.walkerSpeed * S.speed * dt;
        if (Math.abs(tx - w.x) < 6) {
          const car = S.slots[target];
          car.need--;
          sfx('pop', 0.35);
          S.walkers.splice(i, 1);
          if (car.need <= 0) departCar(target);
          updateHud();
        }
      } else {
        // 没车可上，走到左侧等待区
        w.x -= CFG.walkerSpeed * S.speed * dt;
        if (w.x < 96) {
          S.walkers.splice(i, 1);
          S.waiting.push(w.color);
          if (S.waiting.length > CFG.waitLimit) lose('等待区挤爆了：没有车能接走小人');
          updateHud();
        }
      }
    }
  }

  function departCar(slotIndex) {
    const car = S.slots[slotIndex];
    if (!car) return;
    S.slots[slotIndex] = null;
    const beads = S.beadsPerCar;
    const done = fillBeads(car.color, beads);
    if (done < beads) fillAny(beads - done);
    sfx('car_away', 0.5);
    if (S.doneBeads >= S.totalBeads) win();
    else checkStuck();
    updateHud();
  }

  function checkStuck() {
    if (S.status !== 'play') return;
    if (S.queue.length === 0 && S.slots.every((s) => s === null) && S.walkers.length === 0
        && S.waiting.length === 0 && S.doneBeads < S.totalBeads) {
      lose('车全开走了，拼豆图还没拼完');
    }
  }

  function win() {
    S.status = 'win';
    sfx('win', 0.6);
    el('endTitle').textContent = '通关';
    el('endDesc').textContent = `第 ${levelIndex + 1} 关拼完了，${S.totalBeads} 颗珠子全部点亮。`;
    showPanel('panelEnd');
  }

  function lose(reason) {
    S.status = 'lose';
    sfx('lose', 0.45);
    el('endTitle').textContent = '失败';
    el('endDesc').textContent = reason;
    showPanel('panelEnd');
  }

  // ---------- HUD ----------
  function updateHud() {
    const pct = S.totalBeads ? Math.round(S.doneBeads / S.totalBeads * 100) : 0;
    el('progNum').textContent = pct + '%';
    el('slotNum').textContent = `车位 ${S.slots.filter(Boolean).length}/${CFG.slots}`;
    el('waitNum').textContent = `等待 ${S.waiting.length}/${CFG.waitLimit}`;
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1400);
  }

  // ---------- 绘制 ----------
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawBoard() {
    const x0 = L.boardLeft, y0 = L.boardTop, cs = CFG.boardCell;
    ctx.save();
    ctx.shadowColor = 'rgba(70,100,150,.12)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#ffffff';
    roundRect(x0 - 12, y0 - 12, L.boardSize + 24, L.boardSize + 24, 20);
    ctx.fill();
    ctx.restore();

    for (let r = 0; r < 34; r++) {
      for (let c = 0; c < 34; c++) {
        const code = S.cells[r][c];
        if (code === 7000) continue;
        const cx = x0 + c * cs + cs / 2;
        const cy = y0 + r * cs + cs / 2;
        const on = S.filled[r][c];
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.42, 0, Math.PI * 2);
        if (on) {
          ctx.fillStyle = PALETTE[code] || '#9AA0A6';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,.10)';
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(96,120,160,.10)';
          ctx.fill();
        }
      }
    }
  }

  function drawCar(x, y, w, h, car, small) {
    const color = PALETTE[car.color] || '#9AA0A6';
    ctx.save();
    ctx.shadowColor = 'rgba(40,70,110,.20)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = color;
    roundRect(x, y, w, h, small ? 12 : 16);
    ctx.fill();
    ctx.restore();

    // 车顶高光，让它像"车"而不是色块
    ctx.fillStyle = 'rgba(255,255,255,.28)';
    roundRect(x + 6, y + 5, w - 12, h * 0.34, 8);
    ctx.fill();

    ctx.fillStyle = pickTextColor(color);
    ctx.font = `700 ${small ? 20 : 22}px "PingFang SC", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(car.need), x + w / 2, y + h * 0.6);
  }

  function pickTextColor(hex) {
    const v = hex.replace('#', '');
    const r = parseInt(v.slice(0, 2), 16), g = parseInt(v.slice(2, 4), 16), b = parseInt(v.slice(4, 6), 16);
    return (r * 0.299 + g * 0.587 + b * 0.114) > 150 ? '#26303f' : '#ffffff';
  }

  function drawSlots() {
    for (let i = 0; i < CFG.slots; i++) {
      const x = L.slotLeft + i * (L.slotW + L.slotGap);
      const y = L.slotTop;
      const car = S.slots[i];
      ctx.save();
      ctx.setLineDash([7, 7]);
      ctx.strokeStyle = 'rgba(90,120,165,.35)';
      ctx.lineWidth = 2;
      roundRect(x, y, L.slotW, L.slotH, 16);
      ctx.stroke();
      ctx.restore();
      if (car) drawCar(x + 8, y + 8, L.slotW - 16, L.slotH - 16, car, false);
    }
  }

  function drawLane() {
    // 车道底
    ctx.fillStyle = 'rgba(120,150,190,.10)';
    roundRect(40, L.laneTop, W - 80, 74, 18);
    ctx.fill();

    // 等待区
    ctx.fillStyle = 'rgba(120,150,190,.10)';
    roundRect(40, L.laneTop, 96, 74, 18);
    ctx.fill();
    S.waiting.forEach((code, i) => {
      ctx.beginPath();
      ctx.arc(62 + (i % 3) * 26, L.laneTop + 26 + Math.floor(i / 3) * 24, 9, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE[code] || '#9AA0A6';
      ctx.fill();
    });

    // 走动的小人
    S.walkers.forEach((w) => {
      ctx.beginPath();
      ctx.arc(w.x, L.laneTop + 46, 11, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE[w.color] || '#9AA0A6';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.12)';
      ctx.stroke();
    });
  }

  function drawQueue() {
    ctx.save();
    roundRect(24, L.queueTop - 16, W - 48, L.queueH + 32, 22);
    ctx.fillStyle = 'rgba(255,255,255,.72)';
    ctx.fill();
    ctx.restore();

    const size = L.carSize, gap = 10;
    const left = 40 - S.scroll;
    S.queue.forEach((car, i) => {
      const x = left + i * (size + gap);
      if (x > W || x + size < 0) return;
      drawCar(x, L.queueTop, size, size, car, true);
    });

    ctx.fillStyle = 'rgba(90,115,150,.55)';
    ctx.font = '500 13px "PingFang SC", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('车队 · 点一辆停进车位（滚轮可滑）', W / 2, L.queueTop + size + 22);
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    drawBoard();
    drawSlots();
    drawLane();
    drawQueue();
  }

  // ---------- 主循环 ----------
  function tick(dt) {
    if (S.status !== 'play') return;
    S.spawnTimer += dt;
    if (S.spawnTimer >= CFG.walkerInterval / S.speed) {
      S.spawnTimer = 0;
      for (let i = 0; i < CFG.spawnBatch; i++) spawnWalker();
    }
    updateWalkers(dt);
  }

  // 无人操作时的自动托管：车位空着就补一辆车（优先补等待区里有人在等的颜色）
  function autoPilot() {
    if (S.status !== 'play') return;
    if (!S.slots.some((s) => s === null) || !S.queue.length) return;
    const waitingColors = new Set(S.waiting);
    const prefer = S.queue.findIndex((c) => waitingColors.has(c.color));
    tapCar(prefer >= 0 ? prefer : 0);
  }

  // ?sim=秒数 —— 离线快进模拟，用于自测和出图（不开浏览器也能验证规则）
  function simulate(seconds) {
    const step = 1 / 60;
    for (let t = 0; t < seconds && S.status === 'play'; t += step) {
      autoPilot();
      tick(step);
      if (S.queue.length === 0 && S.slots.every((s) => s === null)) break;
    }
    draw();
    return { status: S.status, pct: Math.round(S.doneBeads / S.totalBeads * 100) };
  }

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    tick(dt);
    draw();
    requestAnimationFrame(loop);
  }

  // ---------- 面板 ----------
  function showPanel(id) { el(id).classList.add('show'); if (id === 'panelBook') drawBook(); }
  function hidePanel(id) { el(id).classList.remove('show'); }

  document.addEventListener('click', (e) => {
    const close = e.target.dataset && e.target.dataset.close;
    if (close) hidePanel(close);
    const act = e.target.dataset && e.target.dataset.act;
    if (!act) return;
    if (act === 'refresh') {
      if (S.status === 'play') {
        // 把队列里剩下的车颜色重新洗一遍
        const colors = S.queue.map((c) => c.color);
        for (let i = colors.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [colors[i], colors[j]] = [colors[j], colors[i]];
        }
        S.queue.forEach((c, i) => { c.color = colors[i]; });
        sfx('refresh', 0.45);
        toast('车队颜色已重洗');
      }
    } else if (act === 'clear') {
      const i = S.slots.findIndex(Boolean);
      if (i >= 0) { S.slots[i] = null; sfx('click', 0.4); toast('清掉一辆车位上的车'); updateHud(); }
    } else if (act === 'speed') {
      S.speed = S.speed > 1 ? 1 : 2;
      e.target.textContent = S.speed > 1 ? '速度×1' : '速度×2';
      sfx('speed_up', 0.4);
    } else if (act === 'restart') {
      loadLevel(levelIndex);
    } else if (act === 'next') {
      loadLevel(levelIndex + 1);
    } else if (act === 'levels') {
      showPanel('panelLevels');
    } else if (act === 'book') {
      showPanel('panelBook');
    }
  });

  // ---------- 选关 ----------
  function buildLevelGrid() {
    const grid = el('lvGrid');
    el('lvTotal').textContent = LEVELS.length;
    grid.innerHTML = '';
    LEVELS.forEach((lv, i) => {
      const d = document.createElement('div');
      d.textContent = i + 1;
      d.onclick = () => { loadLevel(i); hidePanel('panelLevels'); };
      grid.appendChild(d);
    });
  }

  // ---------- 图鉴 ----------
  let bookPage = 0;
  function drawBook() {
    const perRow = 8, rowsPerPage = 6, perPage = perRow * rowsPerPage;
    const items = COLLECTION;
    el('bookTotal').textContent = items.length;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = bookCanvas.clientWidth || 600;
    const h = bookCanvas.clientHeight || 500;
    bookCanvas.width = w * dpr;
    bookCanvas.height = h * dpr;
    const g = bookCanvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const cellW = w / perRow, cellH = h / rowsPerPage;
    const start = bookPage * perPage;

    for (let i = 0; i < perPage; i++) {
      const item = items[start + i];
      if (!item) break;
      const col = i % perRow, row = Math.floor(i / perRow);
      const ox = col * cellW + 6, oy = row * cellH + 6;
      const boxW = cellW - 12, boxH = cellH - 12;

      // 归一化到方块内
      const rs = item.cells.map((x) => x.p[0]), cs = item.cells.map((x) => x.p[1]);
      const r0 = Math.min(...rs), r1 = Math.max(...rs), c0 = Math.min(...cs), c1 = Math.max(...cs);
      const gw = Math.max(1, c1 - c0 + 1), gh = Math.max(1, r1 - r0 + 1);
      const s = Math.min(boxW / gw, boxH / gh);
      const px = ox + (boxW - gw * s) / 2, py = oy + (boxH - gh * s) / 2;

      item.cells.forEach((cell) => {
        const [r, c] = cell.p;
        g.fillStyle = `rgb(${cell.c[0]},${cell.c[1]},${cell.c[2]})`;
        g.fillRect(px + (c - c0) * s, py + (r - r0) * s, Math.ceil(s), Math.ceil(s));
      });
    }
  }

  bookCanvas && bookCanvas.addEventListener('wheel', (e) => {
    const perPage = 48;
    const maxPage = Math.ceil(COLLECTION.length / perPage) - 1;
    bookPage = clamp(bookPage + (e.deltaY > 0 ? 1 : -1), 0, maxPage);
    drawBook();
    e.preventDefault();
  }, { passive: false });

  // ---------- 启动 ----------
  async function boot() {
    fit();
    const [pal, lv, col] = await Promise.all([
      fetch('data/palette.json').then((r) => r.json()),
      fetch('data/levels.json').then((r) => r.json()),
      fetch('data/collection.json').then((r) => r.json()).catch(() => []),
    ]);
    PALETTE = pal;
    LEVELS = lv;
    COLLECTION = col;
    buildLevelGrid();
    loadLevel(0);
    // ?demo=1 —— 开局自动停 5 辆车，方便截图 / 快速看效果
    if (/[?&]demo=1/.test(location.search)) {
      for (let i = 0; i < CFG.slots; i++) tapCar(0);
    }
    // ?sim=秒数 —— 快进模拟，直接把结果画出来
    const simMatch = location.search.match(/[?&]sim=(\d+)/);
    if (simMatch) {
      const r = simulate(Number(simMatch[1]));
      document.title = `sim ${r.status} ${r.pct}%`;
      console.log('[sim]', r);
    }
    if (/[?&]book=1/.test(location.search)) showPanel('panelBook');
    requestAnimationFrame(loop);
  }

  boot();
})();
