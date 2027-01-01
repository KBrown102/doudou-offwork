/**
 * 《挪了个啥》资源复刻 · v0.3「豆豆下班」
 * ------------------------------------------------------------------
 * 故事：每颗豆子都是拟人的。白天它们被拼成一件作品（上班），
 *       晚上要回到收纳盒里属于自己的那一小瓶（回家）。
 *       玩家是夜班调度：叫车、排站台、保证没有豆豆被落在板上。
 *
 * 玩法（相对 v0.2 只换皮 + 加"回盒"这条线，规则没动）：
 *   板上的豆豆 = 待下班的人 → 点车队里的通勤小巴 → 停进站台
 *   → 小巴只接同色豆豆，一颗颗被吸上车 → 车满开走 → 飞向自己的瓶子
 *   → 瓶子装满一盏灯亮 → 板子空了 = 全员到家，盒盖合上，成品入册
 *
 * 资源仍全部来自原包（cubeData / cannon_order / bullet_order / 原生 mp3 / 95 个真实色值）
 */
(() => {
  'use strict';

  const CFG = {
    slots: 5,              // 站台数
    suckInterval: 0.075,   // 小巴吸豆间隔（秒）
    perCarInFlight: 3,     // 每辆车同时在飞的豆子数
    flyDur: 0.46,          // 豆子飞行时长
    boardCell: 18,         // 单格最大尺寸
    carCap: 28,            // 一辆车最多接几个人（决定车队长度与节奏）
    carMin: 12,            // 少于这么多人的颜色先不发车，攒到下一层再一起走
    queueVisible: 4,       // 队伍里能看到几辆（后面被"堵"住，看不到颜色）
    finalBoost: 2,         // 车全上场后收尾的倍速：玩家没得点了，只剩看豆子归档
  };

  const W = 720, H = 1280;
  const canvas = document.getElementById('stage');
  let ctx = canvas.getContext('2d');
  const frame = document.getElementById('frame');
  const endCanvas = document.getElementById('endCanvas');

  let PALETTE = {}, LEVELS = [], MARD291 = [], MARD_OF = {};
  let level = null, levelIndex = 0;

  // ---------------- 道具素材 ----------------
  // 小车是白色纸模型，按豆色染色后再画；瓶子、托盘都是程序化绘制，不占贴图。
  const IMG = {};
  function loadImg(key, src) {
    const im = new Image();
    im.decoding = 'async';
    im.src = src;
    im.onload = () => {
      if (key === 'bus') tintCache.clear();
      if (key.startsWith('bg_')) sceneKey = '';
    };
    IMG[key] = im;
  }
  loadImg('bus', 'img/bus_white.webp');
  // 四套场景底图：桌面 / 冰箱门 / 墙面 / 木托
  loadImg('bg_desk', 'img/bg_desk.webp');
  loadImg('bg_fridge', 'img/bg_fridge.webp');
  loadImg('bg_frame', 'img/bg_frame.webp');
  loadImg('bg_key', 'img/bg_key.webp');

  const tintCache = new Map();
  function mixWhite(hex, t) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const f = (v) => Math.round(v + (255 - v) * t);
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  }
  function luminance(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return 1;
    const n = parseInt(m[1], 16);
    return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  }
  function tintedBus(color) {
    const im = IMG.bus;
    if (!im || !im.complete || !im.naturalWidth) return null;
    const key = color;
    if (tintCache.has(key)) return tintCache.get(key);
    // 太深的豆色乘上去会糊成一团黑，先把染色往白里提一档，车身轮廓才看得出来
    const paint = luminance(color) < 0.3 ? mixWhite(color, 0.22) : color;
    const c = document.createElement('canvas');
    c.width = im.naturalWidth;
    c.height = im.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(im, 0, 0);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = paint;
    g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(im, 0, 0);
    g.globalCompositeOperation = 'source-over';
    tintCache.set(key, c);
    return c;
  }
  function ready(key) {
    const im = IMG[key];
    return !!(im && im.complete && im.naturalWidth);
  }

  const S = {
    cells: [], bead: [], rows: 0, cols: 0, cs: 12, bx: 0, by: 0,
    remain: 0, total: 0,
    byColor: {}, initByColor: {}, colorOrder: [],
    queue: [], lanes: [[], [], [], []], laneN: 4, slots: new Array(5).fill(null), slotN: 5,
    flyers: [], parts: [], floats: [], leaving: [],
    suckTimer: {}, status: 'play', scroll: 0, bottleFlash: {},
    exposed: null, exposedDirty: true, lidT: -1, retries: 0,
  };

  const el = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  // ---------------- 布局 ----------------
  const L = {
    boardZoneTop: 96, boardZoneH: 594,
    boardTop: 96,
    boardSize: 560,        // 由场景决定（钥匙扣小、相框大），loadLevel 里覆盖
    get boardLeft() { return (W - this.boardSize) / 2; },
    boxTop: 700,
    slotTop: 900, slotW: 118, slotH: 96, slotGap: 12,
    queueTop: 1032, queueH: 88, carSize: 78,
  };
  L.slotLeft = (W - (CFG.slots * L.slotW + (CFG.slots - 1) * L.slotGap)) / 2;
  // 站台数每关可能变（S.slotN），位宽和居中位置一起重算，别让车位挤出屏幕
  function relayoutSlots() {
    const n = S.slotN || CFG.slots;
    const avail = W - 40;
    L.slotW = Math.min(118, (avail - (n - 1) * L.slotGap) / n);
    L.slotLeft = (W - (n * L.slotW + (n - 1) * L.slotGap)) / 2;
  }

  // 车道：横向铺满，每列两辆可见（队头 + 一辆灰影）
  function relayoutLanes() {
    const n = S.laneN || 4;
    L.laneW = (W - 40) / n;
    L.laneLeft = 20;
    L.carW = Math.min(78, L.laneW - 14);
    L.carH = 72;
  }
  function laneX(i) { return L.laneLeft + i * L.laneW + (L.laneW - L.carW) / 2; }
  function laneCount() {
    let n = 0;
    for (const lane of S.lanes) n += lane.length;
    return n;
  }
  // 只打乱"列的位置"，不动列内顺序：视觉每局不同，但解一定还在
  function shuffleLanes() {
    for (let i = S.lanes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [S.lanes[i], S.lanes[j]] = [S.lanes[j], S.lanes[i]];
    }
  }

  /**
   * 场景按"这件作品现实里多大"来定（中号豆 5mm 一颗）：
   * 钥匙扣 8cm 以内、冰箱贴/摆件 18cm 以内、桌面 27cm 以内、再大就是相框挂画。
   */
  const SCENES = {
    keychain: { size: 300, name: '钥匙扣', hint: '挂在钥匙圈上' },
    fridge: { size: 430, name: '冰箱贴', hint: '吸在冰箱门上' },
    desk: { size: 560, name: '桌面', hint: '摆在桌上' },
    frame: { size: 524, name: '画框', hint: '挂在墙上' },
  };
  function pickScene(rows, cols, total) {
    // 小件挂钥匙圈，中等件吸冰箱，大件摆桌上，最重的作品挂墙
    const m = Math.max(rows, cols);
    let id = 'desk';
    if (m <= 16) id = 'keychain';
    else if (m <= 26) id = 'fridge';
    else if (total > 1100) id = 'frame';
    return { id, ...SCENES[id] };
  }

  const slotCenter = (i) => ({
    x: L.slotLeft + i * (L.slotW + L.slotGap) + L.slotW / 2,
    y: L.slotTop + L.slotH / 2,
  });
  const cellCenter = (r, c) => ({
    x: S.bx + c * S.cs + S.cs / 2,
    y: S.by + r * S.cs + S.cs / 2,
  });
  // 收纳盒的瓶子排布：随本关颜色数从 1 排长到 3 排（对照实物：一盒多排小分装瓶）
  function boxGrid() {
    const n = Math.max(1, S.colorOrder.length);
    const rows = n > 18 ? 3 : n > 9 ? 2 : 1;
    const perRow = Math.ceil(n / rows);
    const gap = Math.min(72, (W - 104) / perRow);
    const h = rows === 1 ? 78 : rows === 2 ? 112 : 156;
    const rowH = (h - 14) / rows;
    const bh = rowH - 10;
    const bw = Math.min(clamp(bh * 0.58, 18, 34), gap - 14);
    return { n, rows, perRow, gap, rowH, h, bw, bh };
  }
  // 某颜色瓶子在收纳盒里的位置
  const bottleSlot = (code) => {
    const g = boxGrid();
    const i = Math.max(0, S.colorOrder.indexOf(code));
    const r = Math.floor(i / g.perRow), c = i % g.perRow;
    const inRow = Math.min(g.perRow, g.n - r * g.perRow);
    const sx = (W - inRow * g.gap) / 2 + g.gap / 2;
    return { x: sx + c * g.gap, y: L.boxTop + 7 + r * g.rowH + g.rowH / 2, r, c, g };
  };

  // 整个 #frame 固定 720×1280 逻辑尺寸后等比缩放：画布、HUD、面板永远同一坐标系
  function fit() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const scale = Math.min(vw / W, vh / H);
    frame.style.transform = `translate(-50%, -50%) scale(${scale})`;
    frame.dataset.fit = `${vw}x${vh}@${scale.toFixed(3)}`;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', fit);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
  // 被嵌进 iframe 时，父页的弹层动画会让盒子的尺寸晚一步到位，补两次对齐
  window.addEventListener('load', () => {
    fit();
    setTimeout(fit, 260);
    setTimeout(fit, 900);
  });

  // ---------------- 音效 ----------------
  // 全部由 sfx.js 用 Web Audio 实时合成，不加载任何音频文件
  let lastPop = 0;
  function sfx(name, vol = 0.45) {
    try { window.DDSfx && window.DDSfx.play(name, vol); } catch (e) { /* 忽略 */ }
  }
  function popSfx() {
    const now = performance.now();
    if (now - lastPop < 55) return;
    lastPop = now;
    sfx('pop', 0.3);
  }

  // ---------------- 关卡 ----------------
  function countBeads(cube) {
    const m = {};
    for (const row of cube) for (const code of row) {
      if (code === 7000) continue;
      m[code] = (m[code] || 0) + 1;
    }
    return m;
  }

  /**
   * 由外到内的"层"：把板子看成一块整料，从空白处往外数格子。
   * depth 1 = 外圈（手能碰到的），depth 2 = 外圈剥掉之后才露出来的，依此类推。
   * 中间有洞的时候，洞壁也算外圈——现实里那个洞里的豆子本来就能直接拆。
   */
  function computeDepths(cells, rows, cols) {
    const d = Array.from({ length: rows }, () => new Array(cols).fill(-1));
    const q = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (cells[r][c] === 7000) { d[r][c] = 0; q.push([r, c]); }
      }
    }
    // 没有空格的实心板：板外算外部，四边豆子就是外层
    if (!q.length) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (r === 0 || c === 0 || r === rows - 1 || c === cols - 1) { d[r][c] = 1; q.push([r, c]); }
        }
      }
    }
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let head = 0;
    while (head < q.length) {
      const [r, c] = q[head++];
      for (const [dy, dx] of dirs) {
        const nr = r + dy, nc = c + dx;
        if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
        if (cells[nr][nc] === 7000 || d[nr][nc] >= 0) continue;
        d[nr][nc] = d[r][c] + 1;
        q.push([nr, nc]);
      }
    }
    return d;
  }

  /**
   * 每个颜色一辆（或几辆）车，一种颜色只在车队里出现一处、挨在一起。
   * 颜色按"最早从第几层露出来"排序：外圈的色排在所有车道的最前面，
   * 所以照队头一路拆下去，永远是先剥完这一层、才轮到下一层。
   * 块再轮转塞进几条车道（块 k → 车道 k%N）：同层的几种颜色会被摊到不同车道，
   * 因此只要这一层没拆完，车道上就总有点得动的头。列内顺序定死，列的左右位置每局随机。
   */
  function buildCarBlocks(cube, rows, cols) {
    const depth = computeDepths(cube, rows, cols);
    const info = new Map(); // color -> {n, minDepth, maxDepth}
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const code = cube[r][c];
        if (code === 7000) continue;
        const dv = Math.max(1, depth[r][c]);
        const cur = info.get(code) || { n: 0, minDepth: dv, maxDepth: dv };
        cur.n++;
        cur.minDepth = Math.min(cur.minDepth, dv);
        cur.maxDepth = Math.max(cur.maxDepth, dv);
        info.set(code, cur);
      }
    }

    const blocks = [];
    // 车序按"由外到内"排：外圈的色先发车，看着才像一层层剥
    [...info.entries()]
      .sort((a, b) => (a[1].minDepth - b[1].minDepth) || (b[1].n - a[1].n))
      .forEach(([color, { n, minDepth }]) => {
        const cars = [];
        let left = n;
        while (left > 0) {
          const cap = Math.min(CFG.carCap, left);
          cars.push({ color, need: cap, need0: cap, band: minDepth });
          left -= cap;
        }
        // 最后那辆不足 carMin 的，并进前一辆，少一次白跑的点击
        if (cars.length > 1 && cars[cars.length - 1].need < CFG.carMin) {
          const tail = cars.pop();
          cars[cars.length - 1].need += tail.need;
          cars[cars.length - 1].need0 += tail.need0;
        }
        blocks.push({ color, band: minDepth, cars });
      });
    return blocks;
  }

  function loadLevel(idx) {
    levelIndex = clamp(idx, 0, LEVELS.length - 1);
    level = LEVELS[levelIndex];

    S.cells = level.cube.map((row) => row.slice());
    S.bead = level.cube.map((row) => row.map((code) => (code === 7000 ? null : 0)));
    S.rows = S.cells.length;
    S.cols = Math.max(...S.cells.map((row) => row.length));

    S.byColor = {};
    S.total = 0;
    for (const row of level.cube) for (const code of row) {
      if (code === 7000) continue;
      S.byColor[code] = (S.byColor[code] || 0) + 1;
      S.total++;
    }

    // 场景 → 板的实际尺寸（作品越大板越大，钥匙扣就是小小一枚）
    S.scene = pickScene(S.rows, S.cols, S.total);
    L.boardSize = Math.min(S.scene.size, L.boardZoneH);
    L.boardTop = L.boardZoneTop + (L.boardZoneH - L.boardSize) / 2;

    S.cs = Math.min(CFG.boardCell, L.boardSize / Math.max(S.rows, S.cols));
    S.bx = L.boardLeft + (L.boardSize - S.cols * S.cs) / 2;
    S.by = L.boardTop + (L.boardSize - S.rows * S.cs) / 2;

    S.initByColor = { ...S.byColor };
    S.remain = S.total;
    // 瓶子按数量从多到少排，多的一眼看到
    S.colorOrder = Object.keys(S.byColor).map(Number).sort((a, b) => S.byColor[b] - S.byColor[a]);
    // 收纳盒在固定区间里垂直居中（1 排矮、3 排高）
    L.boxTop = 700 + (158 - boxGrid().h) / 2;

    // 车队容量与站台数随关卡体量自适应：小图车小一点、站台少一点，大图别排成一条长龙
    CFG.carCap = clamp(Math.ceil(S.total / 26), 12, 60);
    CFG.carMin = clamp(Math.ceil(CFG.carCap * 0.42), 5, 24);
    S.slotN = S.total > 1400 ? 6 : S.total > 500 ? 5 : 4;
    relayoutSlots();

    // 车队分几条车道：大图多一条。块序（层序）是定死的，列的左右位置每局随机
    S.laneN = S.total > 1400 ? 5 : 4;
    relayoutLanes();
    const blocks = buildCarBlocks(level.cube, S.rows, S.cols);
    S.lanes = Array.from({ length: S.laneN }, () => []);
    blocks.forEach((b, k) => {
      const lane = S.lanes[k % S.laneN];
      b.cars.forEach((car) => lane.push(car));
    });
    shuffleLanes();
    S.slots = new Array(S.slotN).fill(null);
    S.flyers = []; S.parts = []; S.floats = []; S.leaving = [];
    S.suckTimer = {}; S.bottleFlash = {}; S.scroll = 0;
    S.exposed = null; S.exposedDirty = true; S.lidT = -1; S.retries = 0; S.adRevived = false;
    S.boostTold = false;
    // 最后一个站台是广告位：开局锁着，看完广告才放车
    S.adSlot = S.slotN - 1;
    S.adOpen = false;
    S.needAbort = false;
    S.idleT = 0;
    S.idleWarned = false;
    S.status = 'play';
    // 重开/切关时豆层必须重建（网格可能长得一样，但板上的豆已经全回来了）
    beadLayer = null; beadKey = '';


    el('lvNum').textContent = levelIndex + 1;
    el('sceneTag').textContent = `${S.scene.name} · ${S.scene.hint}`;
    if (/[?&]fitdbg=1/.test(location.search)) el('sceneTag').textContent = 'FIT ' + frame.dataset.fit;
    hidePanel('panelEnd');
    updateHud();
  }

  /**
   * 堵车让行：队头这辆要的颜色明明还在板上，却被别的豆压着拆不到，
   * 它就一直堵在路口。堵够一会儿就自己退到本列车尾——后面那辆上来试试。
   * 这样任何时刻只要有豆能拆，那条车道上就总能转到一辆能干活的车。
   */
  function rotateStuckHeads(dt) {
    for (let i = 0; i < S.laneN; i++) {
      const line = S.lanes[i];
      if (!line || line.length < 2) continue;
      const head = line[0];
      const reachable = !!(S.exposedByColor && S.exposedByColor[head.color]);
      const hasBeads = !!S.byColor[head.color];
      if (reachable || !hasBeads) { head.stuckT = 0; continue; }
      head.stuckT = (head.stuckT || 0) + dt;
      if (head.stuckT >= 0.9) {
        head.stuckT = 0;
        line.push(line.shift());
      }
    }
  }

  // ---------------- 交互 ----------------
  // 每条车道只露队头那辆能点：后面被堵住，看不见也摸不到
  function carAt(x, y) {
    if (y < L.queueTop || y > L.queueTop + L.carH) return -1;
    const i = Math.floor((x - L.laneLeft) / L.laneW);
    if (i < 0 || i >= S.laneN) return -1;
    const bx = laneX(i);
    return x >= bx - 4 && x <= bx + L.carW + 4 ? i : -1;
  }

  function slotAt(x, y) {
    if (y < L.slotTop || y > L.slotTop + L.slotH) return -1;
    const i = Math.floor((x - L.slotLeft) / (L.slotW + L.slotGap));
    const bx = L.slotLeft + i * (L.slotW + L.slotGap);
    return i >= 0 && i < (S.slotN || CFG.slots) && x >= bx && x <= bx + L.slotW ? i : -1;
  }

  function parkCar(lane) {
    if (S.status !== 'play') return;
    const line = S.lanes[lane];
    if (!line || !line.length) return;
    const car = line[0];
    if (!S.byColor[car.color]) { toast('这个颜色的豆豆都回家了'); return; }
    const free = S.slots.findIndex((s, i) => s === null && (i !== S.adSlot || S.adOpen));
    if (free < 0) {
      const onlyAd = S.slots[S.adSlot] === null && !S.adOpen
        && S.slots.every((s, i) => s === null ? i === S.adSlot : true);
      toast(onlyAd ? '最后一块站台看完广告才开' : '站台占满了，等一辆车装完');
      return;
    }
    line.shift();
    car.lane = lane;
    car.slot = free;
    car.anim = 0;
    
    S.slots[free] = car;
    S.suckTimer[free] = 0;
    sfx('click', 0.4);
    updateHud();
  }

  function abortCar(i) {
    const car = S.slots[i];
    if (!car || S.status !== 'play') return;
    if (car.need <= 0) return;
    S.slots[i] = null;
    // 退回自己那条车道的队尾，不是队头：这就是"堵车"的代价
    const back = { color: car.color, need: car.need, need0: car.need0, band: car.band };
    const lane = S.lanes[car.lane || 0] || S.lanes[0];
    lane.push(back);
    S.retries++;
    dropFlyersFor(i);
    toast('这辆车排到队尾去了');
    updateHud();
  }

  function unlockAdSlot() {
    if (S.status !== 'play' || S.adOpen) return;
    Ads.show('slot', (ok) => {
      if (!ok) { toast('没看完，这块站台还锁着'); return; }
      S.adOpen = true;
      sfx('click', 0.5);
      toast('站台开了，能停一辆车');
      updateHud();
    });
  }

  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * W;
    const y = (e.clientY - rect.top) / rect.height * H;
    const si = slotAt(x, y);
    if (si >= 0) {
      if (si === S.adSlot && !S.adOpen) { unlockAdSlot(); return; }
      abortCar(si);
      return;
    }
    const ci = carAt(x, y);
    if (ci >= 0) parkCar(ci);
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
  }, { passive: false });

  // ---------------- 吸豆 ----------------
  // 露在外面的豆：跟空位或板外四邻接的那一圈，才是手能碰到的。
  // 里层被外圈挡着，就算颜色对也不让拆——这就是"由外到内"。
  function isExposed(r, c) {
    if (S.bead[r][c] !== 0) return false;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dy, dx] of dirs) {
      const nr = r + dy, nc = c + dx;
      if (nr < 0 || nc < 0 || nr >= S.rows || nc >= S.cols) return true;
      if (S.cells[nr][nc] === 7000) return true;
      if (S.bead[nr][nc] === 2) return true;
    }
    return false;
  }

  function exposedCells() {
    if (!S.exposedDirty && S.exposed) return S.exposed;
    const list = [];
    const byColor = {};
    for (let r = 0; r < S.rows; r++) {
      for (let c = 0; c < S.cols; c++) {
        if (S.bead[r][c] === 0 && isExposed(r, c)) {
          const code = S.cells[r][c];
          list.push([r, c, code]);
          byColor[code] = (byColor[code] || 0) + 1;
        }
      }
    }
    S.exposed = list;
    S.exposedByColor = byColor;
    S.exposedDirty = false;
    return list;
  }

  function nearestBead(color, tx, ty) {
    const list = exposedCells();
    let best = null, bestD = Infinity;
    for (const [r, c, code] of list) {
      if (code !== color) continue;
      // 缓存里的列表可能已经被同一帧里别的车抢走了，得再看看现场
      if (S.bead[r][c] !== 0) continue;
      const p = cellCenter(r, c);
      const d = Math.abs(p.x - tx) + Math.abs(p.y - ty) * 0.7;
      if (d < bestD) { bestD = d; best = [r, c]; }
    }
    return best;
  }

  function emitBead(slotIndex) {
    const car = S.slots[slotIndex];
    if (!car || car.need <= 0) return;
    const inFlight = S.flyers.filter((f) => f.slot === slotIndex).length;
    if (inFlight >= CFG.perCarInFlight) return;
    // 车上还差几个就只发几个，路上正在飞的要算进去，别接到超过座位
    if (car.need - inFlight <= 0) return;
    const target = slotCenter(slotIndex);
    const cell = nearestBead(car.color, target.x, target.y);
    if (!cell) return;
    const [r, c] = cell;
    S.bead[r][c] = 1;
    clearBeadAt(r, c);
    const from = cellCenter(r, c);
    S.flyers.push({
      slot: slotIndex, color: car.color,
      x0: from.x, y0: from.y,
      cx: (from.x + target.x) / 2 + (Math.random() - 0.5) * 120,
      cy: (from.y + target.y) / 2 - 120,
      x1: target.x + (Math.random() - 0.5) * 40,
      y1: target.y - 8,
      t: 0, cell: [r, c],
    });
    
  }

  function dropFlyersFor(slotIndex) {
    S.flyers = S.flyers.filter((f) => {
      if (f.slot !== slotIndex) return true;
      S.bead[f.cell[0]][f.cell[1]] = 0;
      repaintBeadCell(f.cell[0], f.cell[1]);
      return false;
    });
  }

  function arrive(f) {
    const car = S.slots[f.slot];
    if (!car) {
      // 车已经开走了：这颗豆算拆下来（板子照样空出来），别留成谁也拆不掉的鬼豆
      S.bead[f.cell[0]][f.cell[1]] = 2;
      S.cells[f.cell[0]][f.cell[1]] = 7000;
      paintHoleAt(f.cell[0], f.cell[1]);
      S.exposedDirty = true;
      S.remain--;
      S.byColor[f.color] = Math.max(0, (S.byColor[f.color] || 0) - 1);
      return;
    }
    S.bead[f.cell[0]][f.cell[1]] = 2;
    S.cells[f.cell[0]][f.cell[1]] = 7000;
    paintHoleAt(f.cell[0], f.cell[1]);
    S.exposedDirty = true;
    S.remain--;
    S.byColor[f.color] = Math.max(0, (S.byColor[f.color] || 0) - 1);
    car.need--;
    car.pop = 1;
    popSfx();
    burst(f.x1, f.y1, PALETTE[f.color] || '#fff', 5);
    if (S.byColor[f.color] === 0) S.bottleFlash[f.color] = 1;
    if (car.need <= 0) departCar(f.slot);
    else if (S.remain <= 0) win();
    updateHud();
  }

  function departCar(slotIndex) {
    const car = S.slots[slotIndex];
    if (!car) return;
    S.slots[slotIndex] = null;
    dropFlyersFor(slotIndex);
    const target = S.colorOrder.includes(car.color) ? bottleSlot(car.color) : { x: W / 2, y: L.boxTop };
    car.leaving = 0;
    car.x0 = slotCenter(slotIndex).x;
    car.tx = target.x;
    car.ty = target.y - 20;
    S.leaving.push(car);
    sfx('car_away', 0.5);
    if (S.remain <= 0) win();
    else checkStuck();
    updateHud();
  }

  function checkStuck() {
    if (S.status !== 'play') return;
    if (laneCount() === 0 && S.slots.every((s) => s === null) && S.remain > 0) {
      lose('车都回场了，板上还留着 ' + S.remain + ' 颗豆豆');
    }
  }

  // ---------------- 特效 ----------------
  // 碎屑只是点缀，超过上限就不再生成——手机上几百个圆点会比整块板还贵
  const PART_MAX = 90;
  function burst(x, y, color, n) {
    if (S.parts.length >= PART_MAX) return;
    for (let i = 0; i < n && S.parts.length < PART_MAX; i++) {
      const a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 90;
      S.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30, life: 0.5, max: 0.5, color, r: 2 + Math.random() * 2 });
    }
  }
  function floatText(x, y, text) { S.floats.push({ x, y, text, life: 0.9, max: 0.9 }); }

  // ---------------- 更新 ----------------
  // 车队全部上场（车道空了、台上还有车）之后，玩家只剩看豆子归档的份，
  // 这一段按倍速跑，收尾不干等。
  function isAllCarsOnStage() {
    return laneCount() === 0 && S.slots.some((c) => c);
  }

  /** 台上每辆车要的颜色，板上一颗都露不出来：这几辆车全得退一辆才动得了 */
  function slotsIdle() {
    const byC = S.exposedByColor || {};
    const cars = S.slots.filter((c) => c && c.need > 0);
    return cars.length > 0 && cars.every((c) => !byC[c.color]);
  }

  /** 台上、车队里所有车要的颜色都露不出来：谁也接不了活，这局到头了 */
  function noOneCanWork() {
    const byC = S.exposedByColor || {};
    const cars = [];
    S.slots.forEach((c) => c && c.need > 0 && cars.push(c));
    S.lanes.forEach((line) => (line || []).forEach((c) => cars.push(c)));
    return cars.length > 0 && cars.every((c) => !byC[c.color]);
  }

  function update(dt) {
    if (S.lidT >= 0) S.lidT = Math.min(3, S.lidT + dt);
    for (const k of Object.keys(S.bottleFlash)) {
      S.bottleFlash[k] = Math.max(0, S.bottleFlash[k] - dt * 1.6);
      if (S.bottleFlash[k] === 0) delete S.bottleFlash[k];
    }

    let boost = 1;
    if (S.status === 'play' && isAllCarsOnStage()) {
      boost = CFG.finalBoost;
      if (!S.boostTold) {
        S.boostTold = true;
        toast(`车都上场了 · 收尾 ${CFG.finalBoost} 倍速`);
      }
    }
    const dtB = dt * boost;

    if (S.status === 'play') {
      exposedCells(); // 顺带把"露在外面的颜色统计"刷一遍

      // 每 0.4 秒判一次活路：台上全在干等 → 提示退车；台上队里全在干等 → 认输
      S.idleT += dt;
      if (S.idleT >= 0.4) {
        S.idleT = 0;
        if (noOneCanWork()) {
          lose(`这几辆车要的颜色都压在下面了，谁也接不了活。板上还剩 ${S.remain} 颗。`);
          return;
        }
        S.needAbort = slotsIdle() && S.slots.every((s) => s !== null);
        if (S.needAbort && !S.idleWarned) {
          S.idleWarned = true;
          toast('台上这几辆车都动不了 · 点一辆让它退下来');
        }
        if (!S.needAbort) S.idleWarned = false;
      }

      rotateStuckHeads(dt);
      S.slots.forEach((car, i) => {
        if (!car) return;
        const flying = S.flyers.some((f) => f.slot === i);
        // 坐满了，等最后几颗落了地再开走（不然会把它们退回板上变成谁也拆不掉的豆）
        if (car.need <= 0) {
          if (!flying) departCar(i);
          return;
        }
        // 该色全板都没了 → 这辆车收工回盒
        if (!S.byColor[car.color] && !flying) { departCar(i); return; }
        // 该色还有，但都被外圈挡着 → 这辆只能干等（堵在这了）
        const canReach = !!(S.exposedByColor && S.exposedByColor[car.color]);
        car.wait = !canReach && !flying;
        car.waitT = car.wait ? (car.waitT || 0) + dt : 0;
        if (car.wait) return;
        S.suckTimer[i] = (S.suckTimer[i] || 0) + dtB;
        while (S.suckTimer[i] >= CFG.suckInterval) {
          S.suckTimer[i] -= CFG.suckInterval;
          emitBead(i);
        }
      });
    }

    // 先把到点的挑出来，再从数组里摘掉，最后统一处理——
    // arrive 里会发车、会重建 S.flyers，边遍历边改会漏/重算
    const landed = [];
    for (const f of S.flyers) {
      f.t += dtB / CFG.flyDur;
      if (f.t >= 1) landed.push(f);
    }
    if (landed.length) {
      S.flyers = S.flyers.filter((f) => f.t < 1);
      for (const f of landed) arrive(f);
    }

    S.slots.forEach((car) => {
      if (!car) return;
      
      car.pop = Math.max(0, (car.pop || 0) - dt * 7);
      car.anim = Math.min(1, (car.anim || 0) + dt * 6);
    });

    for (let i = S.leaving.length - 1; i >= 0; i--) {
      const car = S.leaving[i];
      car.leaving += dtB / 0.7;
      if (car.leaving >= 1) {
        S.leaving.splice(i, 1);
        S.bottleFlash[car.color] = 1;
        burst(car.tx, car.ty, PALETTE[car.color] || '#fff', 8);
      }
    }

    for (let i = S.parts.length - 1; i >= 0; i--) {
      const p = S.parts[i];
      p.life -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 320 * dt;
      if (p.life <= 0) S.parts.splice(i, 1);
    }
    for (let i = S.floats.length - 1; i >= 0; i--) {
      const f = S.floats[i];
      f.life -= dt; f.y -= dt * 34;
      if (f.life <= 0) S.floats.splice(i, 1);
    }
  }

  // ---------------- 离屏层 ----------------
  // 手机上最贵的是"每帧重画一遍"。背景、板子的亚克力/木框、上千颗豆，
  // 这些东西在一局里几乎不变，全塞进离屏画布，每帧只贴一次图。
  const LAYER_DPR = Math.min(2, (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1) || 1);

  function makeLayer(rect) {
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(rect.w * LAYER_DPR));
    cv.height = Math.max(1, Math.ceil(rect.h * LAYER_DPR));
    const c = cv.getContext('2d');
    // 层内照旧用"画布逻辑坐标"作画，只把原点挪到 rect 左上角，省内存又不改调用方
    c.setTransform(LAYER_DPR, 0, 0, LAYER_DPR, -rect.x * LAYER_DPR, -rect.y * LAYER_DPR);
    return { cv, c, x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  }

  function withCtx(c, fn) {
    const old = ctx;
    ctx = c;
    try { fn(); } finally { ctx = old; }
  }

  function blit(layer) {
    if (layer) ctx.drawImage(layer.cv, layer.x, layer.y, layer.w, layer.h);
  }

  // 背景：只在换关/换皮肤时重画
  let sceneLayer = null, sceneKey = '';
  function ensureSceneLayer() {
    if (!S.scene) return null;
    const key = S.scene.id + '|' + (SKIN && SKIN.key ? SKIN.key : '');
    if (sceneLayer && sceneKey === key) return sceneLayer;
    sceneLayer = makeLayer({ x: 0, y: 0, w: W, h: H });
    withCtx(sceneLayer.c, () => drawScene());
    sceneKey = key;
    return sceneLayer;
  }

  // 板载体（相框 / 亚克力片 / 凸点板）：跟着板尺寸走，一关只画一次
  let boardLayer = null, boardKey = '';
  function boardLayerRect() {
    const sz = L.boardSize, m = 90; // 外框 + 投影都落在这一圈里
    return { x: L.boardLeft - m, y: L.boardTop - m, w: sz + m * 2, h: sz + m * 2 + 24 };
  }
  function ensureBoardLayer() {
    if (!S.scene) return null;
    const key = `${S.scene.id}|${L.boardSize}|${L.boardTop}|${L.boardLeft}`;
    if (boardLayer && boardKey === key) return boardLayer;
    const rect = boardLayerRect();
    boardLayer = makeLayer(rect);
    withCtx(boardLayer.c, () => drawBoardFrame());
    boardKey = key;
    return boardLayer;
  }

  // 豆层：一关画一次，之后拆一颗擦一格，不再每帧遍历整块板
  let beadLayer = null, beadCtx = null, beadKey = '';
  function beadLayerRect() {
    const sz = L.boardSize, m = 8;
    return { x: L.boardLeft - m, y: L.boardTop - m, w: sz + m * 2, h: sz + m * 2 };
  }
  function ensureBeadLayer() {
    if (!S.scene) return null;
    const key = `${S.scene.id}|${S.cs}|${S.bx}|${S.by}|${S.rows}x${S.cols}`;
    if (beadLayer && beadKey === key) return beadLayer;
    beadLayer = makeLayer(beadLayerRect());
    beadCtx = beadLayer.c;
    withCtx(beadCtx, () => {
      for (let r = 0; r < S.rows; r++) {
        for (let c = 0; c < S.cols; c++) {
          const st = S.bead[r][c];
          if (st === 0) paintBeadAt(r, c);
          else if (st === 2) paintHoleAt(r, c);
        }
      }
    });
    beadKey = key;
    return beadLayer;
  }

  // 一颗豆画进豆层
  function paintBeadAt(r, c) {
    if (!beadCtx) return;
    const p = cellCenter(r, c);
    withCtx(beadCtx, () => tile(p.x, p.y, S.cs + 0.4, PALETTE[S.cells[r][c]] || '#9AA0A6'));
  }
  // 拆走后留下的板孔（透明度固定，不再每帧跟着剩余量重算）
  function paintHoleAt(r, c) {
    if (!beadCtx) return;
    const p = cellCenter(r, c);
    beadCtx.beginPath();
    beadCtx.arc(p.x, p.y, Math.max(1.4, S.cs * 0.15), 0, Math.PI * 2);
    beadCtx.fillStyle = 'rgba(206,186,164,.12)';
    beadCtx.fill();
  }
  // 豆离板（飞向车）时把这一格擦成空白；擦得比豆略大一点，免得留毛边
  function clearBeadAt(r, c) {
    if (!beadCtx) return;
    const p = cellCenter(r, c);
    const s = S.cs + 2;
    beadCtx.clearRect(p.x - s / 2, p.y - s / 2, s, s);
  }
  // 按当前状态重画一格（豆被退回板上时用）
  function repaintBeadCell(r, c) {
    clearBeadAt(r, c);
    if (S.bead[r][c] === 0) paintBeadAt(r, c);
    else if (S.bead[r][c] === 2) paintHoleAt(r, c);
  }

  // ---------------- 基础绘制 ----------------
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function shade(hex, amt) {
    const v = hex.replace('#', '');
    let r = parseInt(v.slice(0, 2), 16), g = parseInt(v.slice(2, 4), 16), b = parseInt(v.slice(4, 6), 16);
    r = clamp(Math.round(r + amt * 255), 0, 255);
    g = clamp(Math.round(g + amt * 255), 0, 255);
    b = clamp(Math.round(b + amt * 255), 0, 255);
    return `rgb(${r},${g},${b})`;
  }

  /**
   * 一颗豆：熨烫后的小方块，整格铺满、彼此相切（拼豆成品是粘在一起的一整片，不是散珠）。
   * 立体感只靠"顶面亮带 + 底边暗带 + 极细缝"，不留空隙。
   */
  function tile(cx, cy, s, color, alpha = 1, face = false) {
    const x = cx - s / 2, y = cy - s / 2;
    const r = s * 0.24;
    ctx.globalAlpha = alpha;
    // 底色
    ctx.fillStyle = color;
    roundRect(x, y, s, s, r);
    ctx.fill();
    // 顶面受光
    ctx.fillStyle = 'rgba(255,255,255,.20)';
    roundRect(x + s * 0.10, y + s * 0.10, s * 0.80, s * 0.30, r * 0.7);
    ctx.fill();
    // 底边暗面
    ctx.fillStyle = 'rgba(0,0,0,.13)';
    roundRect(x + s * 0.10, y + s * 0.64, s * 0.80, s * 0.26, r * 0.6);
    ctx.fill();
    // 极细缝：区分个体，但不留间隙
    if (s > 5) {
      ctx.strokeStyle = 'rgba(38,32,28,.20)';
      ctx.lineWidth = Math.max(0.5, s * 0.045);
      roundRect(x + 0.5, y + 0.5, s - 1, s - 1, r);
      ctx.stroke();
    }

    if (face && s >= 8) {
      const e = s * 0.075;
      ctx.fillStyle = 'rgba(32,28,26,.8)';
      ctx.beginPath(); ctx.arc(cx - s * 0.16, cy - s * 0.02, e, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + s * 0.16, cy - s * 0.02, e, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy + s * 0.14, s * 0.10, 0.12 * Math.PI, 0.88 * Math.PI);
      ctx.strokeStyle = 'rgba(32,28,26,.62)';
      ctx.lineWidth = Math.max(0.7, s * 0.045);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 通勤小巴（这一色豆豆的班车）
  function drawBus(x, y, w, h, car, small) {
    const color = PALETTE[car.color] || '#9AA0A6';
    const pop = car.pop || 0;

    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    const sc = 1 + pop * 0.06;
    ctx.scale(sc, sc);
    ctx.translate(-(x + w / 2), -(y + h / 2));

    // 车影
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h + 1, w * 0.42, h * 0.09, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(110,86,62,.15)';
    ctx.fill();

    const sprite = tintedBus(color);
    if (sprite) {
      // 白色小巴贴图按豆色染色：车顶、车窗、车轮、后视镜都在图里
      ctx.drawImage(sprite, x - w * 0.06, y - h * 0.02, w * 1.12, h * 1.06);
    } else {
      // 素材没加载出来时退回旧画法，别让场上空一块
      ctx.fillStyle = color;
      roundRect(x, y + h * 0.16, w, h * 0.76, w * 0.16);
      ctx.fill();
      ctx.fillStyle = shade(color, -0.16);
      roundRect(x + w * 0.10, y + h * 0.02, w * 0.80, h * 0.26, w * 0.12);
      ctx.fill();
      ctx.fillStyle = 'rgba(46,40,36,.20)';
      roundRect(x + w * 0.17, y + h * 0.245, w * 0.66, h * 0.145, w * 0.05);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.40)';
      roundRect(x + w * 0.20, y + h * 0.265, w * 0.26, h * 0.055, w * 0.03);
      ctx.fill();
      ctx.fillStyle = 'rgba(66,56,48,.88)';
      ctx.beginPath(); ctx.arc(x + w * 0.24, y + h * 0.935, h * 0.075, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + w * 0.76, y + h * 0.935, h * 0.075, 0, Math.PI * 2); ctx.fill();
    }

    // 车灯眼睛（小巴也是豆豆，有脸）
    const er = w * 0.082, ey = y + h * 0.525;
    [0.31, 0.69].forEach((px) => {
      const cx = x + w * px;
      ctx.beginPath(); ctx.arc(cx, ey, er, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,253,246,.96)'; ctx.fill();
      ctx.beginPath(); ctx.arc(cx + er * 0.12, ey + er * 0.10, er * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(52,44,38,.9)'; ctx.fill();
      ctx.beginPath(); ctx.arc(cx - er * 0.16, ey - er * 0.28, er * 0.20, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fill();
    });

    // 人数牌（这色被外圈挡着、只能干等的时候，牌子变成"等"）
    const nw = w * 0.44, nh = h * 0.20;
    const nx = x + w / 2 - nw / 2, ny = y + h * 0.665;
    ctx.fillStyle = car.wait ? 'rgba(255,214,140,.98)' : 'rgba(255,253,247,.95)';
    roundRect(nx, ny, nw, nh, nh * 0.36);
    ctx.fill();
    ctx.fillStyle = car.wait ? 'rgba(154,98,26,.96)' : 'rgba(58,44,34,.92)';
    ctx.font = `800 ${Math.round(nh * 0.80)}px "PingFang SC", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(car.wait ? '等' : String(car.need), x + w / 2, ny + nh * 0.54);

    // 车轮
    ctx.fillStyle = 'rgba(66,56,48,.88)';
    ctx.beginPath(); ctx.arc(x + w * 0.24, y + h * 0.935, h * 0.075, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + w * 0.76, y + h * 0.935, h * 0.075, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // ---------------- 场景绘制 ----------------
  // 同一个游戏放在不同地方：桌上 / 冰箱门上 / 墙上相框 / 钥匙圈上。板子尺寸由场景定。
  function woodBg(top, mid, bot, lines = 26) {
    top = top || SKIN.top; mid = mid || SKIN.mid; bot = bot || SKIN.bot;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, top);
    g.addColorStop(0.45, mid);
    g.addColorStop(1, bot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.strokeStyle = '#8a6a4a';
    for (let i = 0; i < lines; i++) {
      const y = i * (H / lines) + (i % 3) * 7;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(W * 0.3, y + 8, W * 0.7, y - 8, W, y + 4);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    const r = ctx.createRadialGradient(W * 0.5, -100, 40, W * 0.5, 200, 720);
    r.addColorStop(0, 'rgba(255,255,255,.85)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = r;
    ctx.fillRect(0, 0, W, 900);
  }

  function drawSceneDesk() {
    woodBg();
    // 右上角露出一角的咖啡杯：只占板区，不压收纳盒和站台
    ctx.save();
    ctx.beginPath();
    ctx.arc(W + 18, 600, 92, 0, Math.PI * 2);
    ctx.fillStyle = '#fdfaf4';
    ctx.fill();
    ctx.strokeStyle = 'rgba(180,152,124,.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(W + 18, 600, 74, 0, Math.PI * 2);
    ctx.fillStyle = '#e8dccb';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(W + 18, 600, 66, 0, Math.PI * 2);
    ctx.fillStyle = '#c9a887';
    ctx.fill();
    ctx.restore();
    // 左上便签 + 胶带
    ctx.save();
    ctx.translate(58, 128);
    ctx.rotate(-0.07);
    ctx.fillStyle = 'rgba(255,250,232,.92)';
    ctx.fillRect(-34, -40, 68, 78);
    ctx.fillStyle = 'rgba(226,196,120,.55)';
    ctx.fillRect(-20, -46, 40, 12);
    ctx.strokeStyle = 'rgba(160,136,110,.35)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(-24, -14 + i * 16);
      ctx.lineTo(22, -14 + i * 16);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSceneFridge() {
    // 冰箱门：浅灰金属 + 竖向拉丝
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#eef1f3');
    g.addColorStop(0.5, '#e4e8ea');
    g.addColorStop(1, '#dde2e5');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = 0.05;
    for (let x = 0; x < W; x += 3) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.strokeStyle = '#5a6a72';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    // 门缝 + 拉手
    ctx.fillStyle = 'rgba(120,132,138,.35)';
    ctx.fillRect(86, 0, 3, H);
    ctx.fillStyle = '#cdd4d8';
    roundRect(54, 300, 18, 250, 9);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    roundRect(57, 306, 6, 238, 3);
    ctx.fill();
    // 便签 + 两颗圆磁压在便签上沿，凑成一个"吸在门上"的组合
    const noteX = W - 92, noteY = 648;
    ctx.save();
    ctx.translate(noteX, noteY);
    ctx.rotate(0.05);
    ctx.fillStyle = 'rgba(255,248,214,.95)';
    ctx.fillRect(-30, -30, 60, 64);
    ctx.fillStyle = 'rgba(232,169,64,.18)';
    ctx.fillRect(-24, -24, 48, 3);
    ctx.restore();
    [[noteX - 22, noteY - 26, '#e8734a'], [noteX + 20, noteY - 30, '#3aa6a6']].forEach(([x, y, c]) => {
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x - 3, y - 3, 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,.5)';
      ctx.fill();
    });
  }

  function drawSceneFrame() {
    // 墙面 + 壁纸竖纹
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#f4efe7');
    g.addColorStop(1, '#e9e2d7');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = 0.045;
    for (let x = 0; x < W; x += 24) {
      ctx.fillStyle = '#8b7a64';
      ctx.fillRect(x, 0, 10, H);
    }
    ctx.restore();
    const r = ctx.createRadialGradient(W * 0.5, 120, 60, W * 0.5, 420, 640);
    r.addColorStop(0, 'rgba(255,255,255,.5)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = r;
    ctx.fillRect(0, 0, W, 1100);
  }

  function drawSceneKeychain() {
    woodBg('#f3e6d4', '#ecdbc5', '#e3cfb4', 20);
    // 右上角的钥匙圈 + 钥匙
    const cx = W - 96, cy = 150;
    ctx.save();
    ctx.strokeStyle = '#b9bdc2';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(cx, cy, 33, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 39, Math.PI * 0.9, Math.PI * 1.5);
    ctx.stroke();
    // 钥匙
    ctx.translate(cx, cy + 44);
    ctx.rotate(0.22);
    ctx.fillStyle = '#c9cdd2';
    roundRect(-9, 0, 18, 62, 6);
    ctx.fill();
    ctx.fillStyle = '#b0b5ba';
    roundRect(2, 44, 20, 8, 3);
    ctx.fill();
    roundRect(2, 56, 14, 8, 3);
    ctx.fill();
    ctx.restore();
    // 链子：从环垂到板子顶部
    const chainTo = L.boardTop - 4;
    ctx.strokeStyle = 'rgba(196,198,202,.95)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 33);
    ctx.bezierCurveTo(cx - 6, cy + 60, W * 0.62, chainTo - 60, W * 0.52, chainTo);
    ctx.stroke();
  }

  function drawScene() {
    // 底图：有素材就用素材铺满，没有就退回到程序画法
    const bg = { fridge: 'bg_fridge', frame: 'bg_frame', keychain: 'bg_key' }[S.scene.id] || 'bg_desk';
    if (ready(bg)) {
      ctx.drawImage(IMG[bg], 0, 0, W, H);
      return;
    }
    switch (S.scene.id) {
      case 'fridge': drawSceneFridge(); break;
      case 'frame': drawSceneFrame(); break;
      case 'keychain': drawSceneKeychain(); break;
      default: drawSceneDesk();
    }
  }

  // 板载体：相框 / 亚克力片 / 凸点板。画进离屏层，一关只走一次
  function drawBoardFrame() {
    const x0 = L.boardLeft, y0 = L.boardTop, sz = L.boardSize;
    const pad = 16;

    // 载体：相框 / 亚克力片 / 凸点板
    if (S.scene.id === 'frame') {
      // 木框 + 白卡纸
      ctx.save();
      ctx.shadowColor = 'rgba(90,66,44,.28)';
      ctx.shadowBlur = 30;
      ctx.shadowOffsetY = 12;
      ctx.fillStyle = '#a9805a';
      roundRect(x0 - pad - 18, y0 - pad - 18, sz + (pad + 18) * 2, sz + (pad + 18) * 2, 8);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(120,86,56,.5)';
      ctx.lineWidth = 2;
      roundRect(x0 - pad - 10, y0 - pad - 10, sz + (pad + 10) * 2, sz + (pad + 10) * 2, 4);
      ctx.stroke();
      ctx.fillStyle = '#fffdf8';
      roundRect(x0 - pad, y0 - pad, sz + pad * 2, sz + pad * 2, 3);
      ctx.fill();
      ctx.fillStyle = 'rgba(120,90,60,.06)';
      ctx.fillRect(x0 - pad, y0 - pad, sz + pad * 2, 8);
    } else if (S.scene.id === 'fridge' || S.scene.id === 'keychain') {
      // 亚克力薄片
      ctx.save();
      ctx.shadowColor = 'rgba(90,70,50,.20)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 7;
      ctx.fillStyle = 'rgba(255,255,255,.72)';
      roundRect(x0 - 12, y0 - 12, sz + 24, sz + 24, 14);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.lineWidth = 2;
      roundRect(x0 - 12, y0 - 12, sz + 24, sz + 24, 14);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(190,200,206,.55)';
      ctx.lineWidth = 1.5;
      roundRect(x0 - 12, y0 - 12, sz + 24, sz + 24, 14);
      ctx.stroke();
      // 片材厚度：底边一条冷灰斜边 + 顶部内侧一道反光，读起来才像压克力而不是白纸
      ctx.save();
      roundRect(x0 - 12, y0 - 12, sz + 24, sz + 24, 14);
      ctx.clip();
      const thick = ctx.createLinearGradient(0, y0 + sz + 2, 0, y0 + sz + 14);
      thick.addColorStop(0, 'rgba(176,190,198,.55)');
      thick.addColorStop(1, 'rgba(176,190,198,0)');
      ctx.fillStyle = thick;
      ctx.fillRect(x0 - 12, y0 + sz + 2, sz + 24, 14);
      ctx.fillStyle = 'rgba(255,255,255,.5)';
      ctx.fillRect(x0 - 12, y0 - 12, 11, sz + 24);
      ctx.restore();
      if (S.scene.id === 'keychain') {
        // 顶部打孔
        ctx.beginPath();
        ctx.arc(x0 + sz / 2, y0 - 26, 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,.9)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(190,200,206,.7)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    } else {
      // 白色凸点拼豆板
      ctx.save();
      ctx.shadowColor = 'rgba(120,90,60,.18)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = '#fffdf8';
      roundRect(x0 - pad, y0 - pad, sz + pad * 2, sz + pad * 2, 20);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(180,150,120,.35)';
      ctx.lineWidth = 2;
      roundRect(x0 - pad, y0 - pad, sz + pad * 2, sz + pad * 2, 20);
      ctx.stroke();
    }
  }

  // 每帧：贴载体 + 贴豆层，两次 drawImage 代替上千次路径填充
  function drawBoard() {
    blit(ensureBoardLayer());
    blit(ensureBeadLayer());
  }

  // 收纳盒：透明亚克力分格盒 + 每色一小瓶（对照实物：一盒多排小分装瓶）
  function drawBox() {
    const g = boxGrid();
    const top = L.boxTop;
    // 盒宽跟着瓶数走（浅盒放 5 瓶、深盒放 27 瓶），别让空盒撑满屏
    const maxCols = Math.min(g.perRow, g.n);
    const boxW = clamp(maxCols * g.gap + 34, 220, W - 52);
    const boxX = (W - boxW) / 2;
    const h = g.h;
    ctx.save();
    ctx.shadowColor = 'rgba(120,90,60,.16)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = 'rgba(255,253,248,.88)';
    roundRect(boxX, top, boxW, h, 18);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(200,176,150,.55)';
    ctx.lineWidth = 2;
    roundRect(boxX, top, boxW, h, 18);
    ctx.stroke();
    // 亚克力高光
    ctx.save();
    ctx.beginPath();
    roundRect(boxX, top, boxW, h, 18);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,.42)';
    ctx.beginPath();
    ctx.moveTo(boxX, top + h);
    ctx.lineTo(boxX + boxW * 0.34, top);
    ctx.lineTo(boxX + boxW * 0.52, top);
    ctx.lineTo(boxX + boxW * 0.14, top + h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // 分格托盘线：每排一条浅凹槽
    ctx.strokeStyle = 'rgba(180,155,128,.18)';
    ctx.lineWidth = 1.5;
    for (let r = 1; r < g.rows; r++) {
      const y = top + 7 + r * g.rowH - 4;
      ctx.beginPath();
      ctx.moveTo(boxX + 14, y);
      ctx.lineTo(boxX + boxW - 14, y);
      ctx.stroke();
    }

    const bw = g.bw;
    const bh = g.bh;

    S.colorOrder.forEach((code) => {
      const pos = bottleSlot(code);
      const init = S.initByColor[code] || 1;
      const done = 1 - (S.byColor[code] || 0) / init;
      const full = done >= 0.999;
      const flash = S.bottleFlash[code] || 0;
      const color = PALETTE[code] || '#9AA0A6';
      const bxp = pos.x - bw / 2, byp = pos.y - bh / 2 + 3;

      // 瓶身（玻璃感：暖白底 + 左侧亮边）
      ctx.fillStyle = 'rgba(250,246,240,.97)';
      roundRect(bxp, byp, bw, bh, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(166,142,116,.72)';
      ctx.lineWidth = 1.2;
      roundRect(bxp, byp, bw, bh, 6);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      roundRect(bxp + 1.5, byp + 1.5, bw * 0.30, bh - 3, 4);
      ctx.fill();

      // 瓶里的豆柱（从瓶底往上堆）
      const fillH = (bh - 4) * done;
      if (fillH > 0.6) {
        ctx.save();
        roundRect(bxp + 1.5, byp + 1.5, bw - 3, bh - 3, 5);
        ctx.clip();
        const grad = ctx.createLinearGradient(bxp, 0, bxp + bw, 0);
        grad.addColorStop(0, shade(color, -0.12));
        grad.addColorStop(0.4, shade(color, 0.12));
        grad.addColorStop(1, shade(color, -0.18));
        ctx.fillStyle = grad;
        ctx.fillRect(bxp + 1.5, byp + bh - 1.5 - fillH, bw - 3, fillH);
        // 颗粒感：横向浅弧线，像一层层豆子
        ctx.strokeStyle = 'rgba(0,0,0,.10)';
        ctx.lineWidth = 0.8;
        for (let yy = byp + bh - 4; yy > byp + bh - fillH; yy -= 4.2) {
          ctx.beginPath();
          ctx.arc(bxp + bw * 0.5, yy, (bw - 6) / 2, Math.PI * 0.08, Math.PI * 0.92);
          ctx.stroke();
        }
        // 顶部豆面高光
        ctx.fillStyle = 'rgba(255,255,255,.34)';
        ctx.fillRect(bxp + 2.5, byp + bh - 1.5 - fillH, bw - 5, 2.2);
        ctx.restore();
      }

      // 瓶盖（顶面贴色号；满了换金盖，靠盖子认"到家"不靠柱高）
      const capY = byp - 8;
      if (full) {
        const cg = ctx.createLinearGradient(bxp, capY, bxp, capY + 10);
        cg.addColorStop(0, '#ffe9a8');
        cg.addColorStop(1, '#e8a940');
        ctx.fillStyle = cg;
      } else {
        ctx.fillStyle = '#fffdf8';
      }
      roundRect(bxp - 1.5, capY, bw + 3, 10, 4);
      ctx.fill();
      ctx.strokeStyle = full ? 'rgba(198,140,44,.85)' : 'rgba(176,152,126,.5)';
      ctx.lineWidth = 1;
      roundRect(bxp - 1.5, capY, bw + 3, 10, 4);
      ctx.stroke();
      if (full) {
        // 勾
        ctx.beginPath();
        ctx.moveTo(pos.x - 3, capY + 5.6);
        ctx.lineTo(pos.x - 0.6, capY + 7.6);
        ctx.lineTo(pos.x + 3.4, capY + 2.8);
        ctx.strokeStyle = 'rgba(120,80,24,.9)';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(pos.x, capY + 5, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }

      // 满瓶亮灯
      if (full) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 18, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,224,130,${0.16 + 0.20 * Math.sin(Date.now() / 320)})`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 13, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(232,168,64,.55)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      if (flash > 0) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 14 + (1 - flash) * 24, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,222,142,${flash})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    });

    // 盒盖：全员到家时从上面落下来，压住盒口（收工的最后一个动作）
    if (S.lidT >= 0) {
      const t = clamp(S.lidT / 0.85, 0, 1);
      const e = ease(t);
      const lidH = 26;
      const y = (top - 160) + (top - 8 - (top - 160)) * e;
      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 4);
      ctx.shadowColor = 'rgba(120,90,60,.24)';
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 8;
      const lg = ctx.createLinearGradient(0, y, 0, y + lidH);
      lg.addColorStop(0, 'rgba(255,255,255,.97)');
      lg.addColorStop(1, 'rgba(234,222,206,.97)');
      ctx.fillStyle = lg;
      roundRect(boxX - 6, y, boxW + 12, lidH, 10);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(198,172,142,.75)';
      roundRect(boxX + boxW / 2 - 34, y + lidH - 5, 68, 9, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.lineWidth = 2;
      roundRect(boxX - 6, y, boxW + 12, lidH, 10);
      ctx.stroke();
    }
  }

  // 开走的车：钻回收纳盒里（先画，盒子会盖住它，视觉上就是"进盒"）
  function drawLeaving() {
    for (const car of S.leaving) {
      const t = ease(car.leaving);
      const x = car.x0 - (L.slotW - 12) / 2 + t * (car.tx - car.x0 + (L.slotW - 12) / 2);
      const y = L.slotTop + 6 + t * (car.ty - L.slotTop - 6) - Math.sin(Math.PI * t) * 90;
      const sc = 1 - t * 0.55;
      ctx.save();
      ctx.globalAlpha = 1 - t * 0.9;
      ctx.translate(x + (L.slotW - 12) / 2, y + (L.slotH - 12) / 2);
      ctx.scale(sc, sc);
      ctx.translate(-(L.slotW - 12) / 2, -(L.slotH - 12) / 2);
      drawBus(0, 0, L.slotW - 12, L.slotH - 12, car, false);
      ctx.restore();
    }
  }

  function drawStations() {
    for (let i = 0; i < (S.slotN || CFG.slots); i++) {
      const x = L.slotLeft + i * (L.slotW + L.slotGap);
      const y = L.slotTop;
      const car = S.slots[i];
      const locked = i === S.adSlot && !S.adOpen;
      ctx.save();
      ctx.setLineDash([7, 7]);
      ctx.strokeStyle = car ? 'rgba(216,160,120,.0)' : locked ? 'rgba(196,150,96,.75)' : 'rgba(176,150,124,.55)';
      ctx.lineWidth = locked ? 2.4 : 2;
      roundRect(x, y, L.slotW, L.slotH, 16);
      if (locked) {
        ctx.fillStyle = 'rgba(246,232,208,.72)';
        ctx.fill();
      }
      ctx.stroke();
      ctx.restore();
      if (locked) {
        ctx.fillStyle = 'rgba(150,104,58,.92)';
        ctx.font = '800 12px "PingFang SC", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('广告位', x + L.slotW / 2, y + L.slotH / 2 - 4);
        ctx.font = '600 11px "PingFang SC", system-ui, sans-serif';
        ctx.fillStyle = 'rgba(176,132,84,.95)';
        ctx.fillText('▶ 看完可用', x + L.slotW / 2, y + L.slotH / 2 + 12);
      } else if (!car) {
        ctx.fillStyle = 'rgba(160,134,110,.5)';
        ctx.font = '600 13px "PingFang SC", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('空站台', x + L.slotW / 2, y + L.slotH / 2 + 4);
      } else {
        drawBus(x + 6, y + 4, L.slotW - 12, L.slotH - 10, car, false);
      }

      // 站台号（压在车上面，避免被车盖掉）
      ctx.save();
      ctx.shadowColor = 'rgba(120,90,60,.22)';
      ctx.shadowBlur = 6;
      ctx.fillStyle = 'rgba(255,253,248,.96)';
      ctx.beginPath();
      ctx.arc(x + 13, y + 13, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(196,170,144,.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x + 13, y + 13, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(146,116,92,.98)';
      ctx.font = '800 11px "PingFang SC", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), x + 13, y + 14);
    }
  }

  // 被堵在后头的车：只画一个影子，颜色看不见，只能猜
  function drawBlockedBus(x, y, w, h, hint) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = 'rgba(176,160,142,.55)';
    roundRect(x, y + h * 0.16, w, h * 0.76, w * 0.16);
    ctx.fill();
    ctx.fillStyle = 'rgba(150,134,116,.45)';
    roundRect(x + w * 0.10, y + h * 0.02, w * 0.80, h * 0.26, w * 0.12);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(120,100,84,.55)';
    ctx.font = `800 ${Math.round(w * 0.3)}px "PingFang SC", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', x + w / 2, y + h * 0.56);
    // 后面第一辆偷看得到一点车漆：给个色点当线索，别让人纯蒙
    if (hint) {
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.22, Math.max(3, w * 0.10), 0, Math.PI * 2);
      ctx.fillStyle = PALETTE[hint] || '#9AA0A6';
      ctx.globalAlpha = 0.9;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawQueue() {
    const n = S.laneN || 4;
    const headY = L.queueTop;
    const total = laneCount();
    const cardTop = headY - 16;
    const cardH = L.carH + 40;

    ctx.save();
    roundRect(16, cardTop, W - 32, cardH, 20);
    ctx.fillStyle = 'rgba(255,253,248,.62)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(206,182,156,.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    if (!total) {
      ctx.fillStyle = 'rgba(146,118,92,.9)';
      ctx.font = '600 13px "PingFang SC", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('车队空了 · 最后一班车收工了', W / 2, cardTop + cardH / 2);
      return;
    }

    // 车道一律画满 n 条：没车的列也留个空位，不然整片区域会歪向一边
    for (let i = 0; i < n; i++) {
      const line = S.lanes[i] || [];
      const x = laneX(i);
      if (!line.length) {
        ctx.save();
        ctx.setLineDash([5, 5]);
        roundRect(x, headY + 4, L.carW, L.carH - 8, 10);
        ctx.strokeStyle = 'rgba(190,166,140,.55)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = 'rgba(186,160,132,.85)';
        ctx.font = '600 11px "PingFang SC", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('空闲', x + L.carW / 2, headY + L.carH / 2 - 2);
        continue;
      }
      // 队头：这一列唯一能上的那辆
      ctx.save();
      ctx.beginPath();
      roundRect(x - 2, headY + 2, L.carW + 4, L.carH, 12);
      ctx.fillStyle = 'rgba(232,169,64,.22)';
      ctx.fill();
      ctx.restore();
      drawBus(x, headY, L.carW, L.carH, line[0], true);

      if (line.length > 1) {
        // 后面还堵着几辆：给个数字，再漏一点下一辆的车漆当线索
        const bw = 22, bh = 16, bx = x + L.carW - bw - 1, by = headY + L.carH - bh - 2;
        ctx.beginPath();
        roundRect(bx, by, bw, bh, 8);
        ctx.fillStyle = 'rgba(88,66,48,.86)';
        ctx.fill();
        ctx.fillStyle = '#fff4e2';
        ctx.font = '800 10px "PingFang SC", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`+${line.length - 1}`, bx + bw / 2, by + bh / 2);
        ctx.beginPath();
        ctx.arc(x + 9, headY + 9, 5, 0, Math.PI * 2);
        ctx.fillStyle = PALETTE[line[1].color] || '#9AA0A6';
        ctx.globalAlpha = 0.92;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    ctx.fillStyle = S.needAbort ? 'rgba(186,96,48,.95)' : 'rgba(146,118,92,.9)';
    ctx.font = S.needAbort ? '800 12px "PingFang SC", system-ui, sans-serif' : '600 12px "PingFang SC", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(S.needAbort ? '台上都动不了 · 点一辆车让它退下来换辆能干的' : '车队 · 点最前面那辆，后面堵着', W / 2, cardTop + cardH + 14);
  }
  function drawFlyers() {
    for (const f of S.flyers) {
      const t = ease(f.t);
      const mt = 1 - t;
      const x = mt * mt * f.x0 + 2 * mt * t * f.cx + t * t * f.x1;
      const y = mt * mt * f.y0 + 2 * mt * t * f.cy + t * t * f.y1;
      const sz = S.cs * (1 + 0.30 * Math.sin(Math.PI * Math.min(1, f.t * 1.6)));
      tile(x, y, sz, PALETTE[f.color] || '#9AA0A6', 1, true);
    }
  }

  function drawFx() {
    for (const p of S.parts) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const f of S.floats) {
      ctx.globalAlpha = Math.max(0, f.life / f.max);
      ctx.fillStyle = '#4a3a2c';
      ctx.font = '800 16px "PingFang SC", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    blit(ensureSceneLayer());
    drawBoard();
    drawLeaving();
    drawBox();
    drawStations();
    drawQueue();
    drawFlyers();
    drawFx();
  }

  // ---------------- HUD ----------------
  function updateHud() {
    const pct = S.total ? Math.round((S.total - S.remain) / S.total * 100) : 0;
    el('progNum').textContent = pct + '%';
    el('slotNum').textContent = `站台 ${S.slots.filter(Boolean).length}/${S.slotN || CFG.slots}`;
    el('waitNum').textContent = `剩 ${S.remain} 颗`;
    const full = S.colorOrder.filter((c) => (S.byColor[c] || 0) === 0).length;
    el('boxNum').textContent = `盒 ${full}/${S.colorOrder.length} 色`;
    if (window.DDSfx) window.DDSfx.setIntensity(0.16 + pct / 100 * 0.62);
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1400);
  }

  // ---------------- 结算 ----------------
  function win() {
    if (S.status !== 'play') return;
    S.status = 'win';
    sfx('pindou_complete', 0.6);
    setTimeout(() => sfx('win', 0.5), 420);
    el('endTitle').textContent = '全员到家';
    el('endDesc').textContent = `第 ${levelIndex + 1} 天收工，${S.total} 颗豆豆都回盒了。今天的作品已经熨好，入册。`;
    markCleared(levelIndex);
    const rv = el('btnRevive');
    if (rv) rv.classList.add('hide');
    // 盒盖先落下来（0.85s），盖稳了再弹结算卡
    S.lidT = 0;
    setTimeout(() => { showPanel('panelEnd'); drawEndArt(); }, 1450);
    updateHud();
  }

  function lose(reason) {
    if (S.status !== 'play') return;
    S.status = 'lose';
    sfx('lose', 0.45);
    el('endTitle').textContent = '有人没赶上';
    el('endDesc').textContent = reason;
    const rv = el('btnRevive');
    if (rv) rv.classList.toggle('hide', S.adRevived);   // 一关只给一次
    showPanel('panelEnd');
    drawEndArt();
  }

  function drawEndArt() {
    if (!endCanvas) return;
    const paint = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = endCanvas.clientWidth || 300;
      endCanvas.width = w * dpr;
      endCanvas.height = w * dpr;
      const g = endCanvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, w);
      // 卡纸衬底
      g.fillStyle = '#fdfaf3';
      g.fillRect(0, 0, w, w);
      const rows = level.cube.length;
      const cols = Math.max(...level.cube.map((r) => r.length));
      const cs = w / Math.max(rows, cols);
      const ox = (w - cols * cs) / 2, oy = (w - rows * cs) / 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < level.cube[r].length; c++) {
          const code = level.cube[r][c];
          if (code === 7000) continue;
          const cx = ox + c * cs + cs / 2, cy = oy + r * cs + cs / 2;
          // 熨好之后是一整片，不留缝
          g.beginPath();
          g.rect(cx - cs / 2, cy - cs / 2, cs + 0.4, cs + 0.4);
          g.fillStyle = PALETTE[code] || '#9AA0A6';
          g.fill();
        }
      }
      // 熨烫后的柔光
      const rg = g.createRadialGradient(w * 0.5, w * 0.35, w * 0.1, w * 0.5, w * 0.5, w * 0.8);
      rg.addColorStop(0, 'rgba(255,255,255,.16)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, w);
    };
    paint();
    requestAnimationFrame(paint);
  }

  // ---------------- 面板 ----------------
  function showPanel(id) {
    el(id).classList.add('show');
    if (id === 'panelBook') buildBook();
    if (id === 'panelPalette') buildPalGrid();
    if (id === 'panelEnd') el('endMask').classList.add('show');
  }
  function hidePanel(id) {
    el(id).classList.remove('show');
    if (id === 'panelEnd') el('endMask').classList.remove('show');
  }

  let palGridBuilt = false;
  function buildPalGrid() {
    if (palGridBuilt || !MARD291.length) return;
    palGridBuilt = true;
    const grid = el('palGrid');
    el('palTotal').textContent = MARD291.length;
    const frag = document.createDocumentFragment();
    MARD291.forEach((m) => {
      const d = document.createElement('div');
      d.style.background = m.hex;
      d.title = `${m.code} ${m.hex}`;
      const s = document.createElement('span');
      s.textContent = m.code;
      d.appendChild(s);
      frag.appendChild(d);
    });
    grid.appendChild(frag);
  }

  document.addEventListener('click', (e) => {
    const ds = e.target.dataset || {};
    if (ds.close) hidePanel(ds.close);
    const act = ds.act;
    if (!act) return;
    if (act === 'refresh') {
      if (S.status !== 'play') return;
      // 换班车：把几条车道的位置重新洗一遍（列内顺序不动，车总量守恒）
      Ads.show('refresh', (ok) => {
        if (!ok) { toast('取消了，班次没换'); return; }
        shuffleLanes();
        sfx('refresh', 0.45);
        toast('调度改班次了');
        updateHud();
      });
    } else if (act === 'speedPanel') {
      refreshSpeedPanel();
      showPanel('panelSpeed');
    } else if (act === 'speedUp') {
      speedUpByAd();
    } else if (act === 'shop') {
      buildShop();
      showPanel('panelShop');
    } else if (act === 'restart') {
      restartByAd();
    } else if (act === 'next') {
      loadLevel(levelIndex + 1);
    } else if (act === 'levels') {
      showPanel('panelLevels');
    } else if (act === 'book') {
      showPanel('panelBook');
    } else if (act === 'palette') {
      showPanel('panelPalette');
    } else if (act === 'savePattern') {
      savePattern();
    } else if (act === 'patBom') {
      openBom();
    } else if (act === 'copyBom') {
      copyBom();
    } else if (act === 'revive') {
      reviveByAd();
    } else if (act === 'closeBom') {
      hidePanel('panelBom');
    }
  });

  // 小店：点皮肤 → 已拥有就换上，没拥有就先领取
  document.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('[data-skin]') : null;
    if (!btn) return;
    const key = btn.dataset.skin;
    if (SAVE.skin === key) return;
    if (SAVE.skins.includes(key)) {
      SAVE.skin = key;
      applySkin(key);
      saveSave2();
      buildShop();
      sfx('click', 0.4);
      toast('桌面换好了');
      return;
    }
    Ads.show('shop', (ok) => {
      if (!ok) { toast('取消了，皮肤没到手'); return; }
      SAVE.skins.push(key);
      SAVE.skin = key;
      applySkin(key);
      saveSave2();
      buildShop();
      toast('皮肤到手，直接给你换上了');
    });
  });

  // 作品册里点一件 → 打开图纸（未入册的不给开，逼玩家去闯这一关）
  document.addEventListener('click', (e) => {
    const cell = e.target.closest ? e.target.closest('[data-book]') : null;
    if (!cell) return;
    const i = Number(cell.dataset.book);
    if (!isUnlocked(i)) { toast('还没入册 · 先完成「' + artName(i) + '」'); return; }
    openPattern(i);
  });

  function buildLevelGrid() {
    const grid = el('lvGrid');
    el('lvTotal').textContent = LEVELS.length;
    grid.innerHTML = '';
    LEVELS.forEach((lv, i) => {
      const open = isUnlocked(i);
      const d = document.createElement('div');
      d.textContent = i < S.miniCount ? lv.name.replace(/^(钥匙扣|冰箱贴)·/, '') : '第' + (i + 1) + '天';
      if (open) {
        d.onclick = () => { loadLevel(i); hidePanel('panelLevels'); };
      } else {
        d.className = 'locked';
        d.onclick = () => toast('按天走，上一件过了这件才开');
      }
      grid.appendChild(d);
    });
  }

  // ---------------- 手速 / 桌面皮肤 ----------------
  // 手速是永久升级：原作也是"当前速度 10 点、每升一级 +1"，升一级 +1 点
  const SAVE2_KEY = 'doudouoff_save_v2';
  const SPD_BASE = 10, SPD_MAX = 20;
  const SAVE = { speedLv: 0, skins: ['sand'], skin: 'sand' };

  function loadSave2() {
    try {
      const o = JSON.parse(localStorage.getItem(SAVE2_KEY) || '{}');
      if (typeof o.speedLv === 'number') SAVE.speedLv = clamp(Math.round(o.speedLv), 0, SPD_MAX);
      if (Array.isArray(o.skins)) SAVE.skins = o.skins.filter((k) => typeof k === 'string');
      if (typeof o.skin === 'string') SAVE.skin = o.skin;
    } catch (e) { /* 隐私模式忽略 */ }
    if (!SAVE.skins.includes('sand')) SAVE.skins.unshift('sand');
    if (!SAVE.skins.includes(SAVE.skin)) SAVE.skin = 'sand';
  }
  function saveSave2() {
    try { localStorage.setItem(SAVE2_KEY, JSON.stringify(SAVE)); } catch (e) { /* 忽略 */ }
  }

  const speedPoints = () => SPD_BASE + SAVE.speedLv;

  function applySpeed() {
    const sp = speedPoints();
    CFG.suckInterval = 0.75 / sp;
    CFG.flyDur = Math.max(0.2, Math.min(0.46, 4.6 / sp));
    const b = el('btnSpeed');
    if (b) b.textContent = `↑ 手速 Lv${SAVE.speedLv}`;
  }

  const SKINS = [
    { key: 'sand', name: '暖沙', top: '#fbf3e8', mid: '#f7ecdd', bot: '#efe2d0', accent: '#e8734a' },
    { key: 'taro', name: '香芋紫', top: '#f8f3fc', mid: '#efe6f6', bot: '#e2d5ef', accent: '#8a6bb5' },
    { key: 'orange', name: '活力橙', top: '#fff6ea', mid: '#ffe8cf', bot: '#f9d6ad', accent: '#ef7a2e' },
    { key: 'beach', name: '夏日沙滩', top: '#f2fbff', mid: '#e6f6fb', bot: '#d2ecf3', accent: '#2f9fb5' },
    { key: 'ash', name: '火山灰', top: '#f6f6f7', mid: '#ebebee', bot: '#dcdce0', accent: '#6b6f76' },
    { key: 'mint', name: '薄荷夜', top: '#eff8f3', mid: '#e0f0e8', bot: '#cde5d9', accent: '#3f8f6e' },
  ];
  let SKIN = SKINS[0];

  function applySkin(key) {
    SKIN = SKINS.find((s) => s.key === key) || SKINS[0];
    const root = document.documentElement;
    if (root && root.style) {
      root.style.setProperty('--accent', SKIN.accent);
      root.style.setProperty('--skin-top', SKIN.top);
      root.style.setProperty('--skin-mid', SKIN.mid);
      root.style.setProperty('--skin-bot', SKIN.bot);
    }
  }

  function refreshSpeedPanel() {
    el('spdLv').textContent = 'Lv' + SAVE.speedLv;
    el('spdNow').textContent = speedPoints();
    const bar = el('spdBar');
    if (bar) bar.style.width = Math.round((speedPoints() / (SPD_BASE + SPD_MAX)) * 100) + '%';
    el('spdTip').textContent = SAVE.speedLv >= SPD_MAX
      ? '手速已经升满，豆豆一上车就没了。'
      : `还能再升 ${SPD_MAX - SAVE.speedLv} 级，升满就顶到 ${SPD_BASE + SPD_MAX} 点。`;
    const b = el('btnSpeedUp');
    if (b) {
      b.disabled = SAVE.speedLv >= SPD_MAX;
      b.textContent = SAVE.speedLv >= SPD_MAX ? '已经升满' : '▶ 升一级';
    }
  }

  function buildShop() {
    const g = el('shopGrid');
    if (!g) return;
    g.innerHTML = '';
    SKINS.forEach((s) => {
      const owned = SAVE.skins.includes(s.key);
      const using = SAVE.skin === s.key;
      const d = document.createElement('div');
      d.className = 'shop-card' + (using ? ' using' : '');
      d.innerHTML = `<div class="shop-swatch" style="background:linear-gradient(165deg,${s.top},${s.mid} 58%,${s.bot})"><i style="background:${s.accent}"></i></div>`
        + `<div class="shop-name">${s.name}</div>`
        + `<button class="shop-btn${owned ? '' : ' ad'}" data-skin="${s.key}"${using ? ' disabled' : ''}>${using ? '使用中' : owned ? '使用' : '▶ 领取'}</button>`;
      g.appendChild(d);
    });
  }

  function speedUpByAd() {
    if (SAVE.speedLv >= SPD_MAX) return;
    Ads.show('speed', (ok) => {
      if (!ok) { toast('取消了，这次不算'); return; }
      SAVE.speedLv = clamp(SAVE.speedLv + 1, 0, SPD_MAX);
      saveSave2();
      applySpeed();
      refreshSpeedPanel();
      sfx('speed_up', 0.5);
      toast(`手速 +1 · 现在 ${speedPoints()} 点`);
    });
  }

  // ---------------- 作品册 / 图纸 ----------------
  // 进度存在 localStorage：通关一件就入册一件，断点续玩
  const SAVE_KEY = 'doudouoff_cleared_v1';
  let CLEARED = new Set();
  function loadProgress() {
    try {
      const arr = JSON.parse(localStorage.getItem(SAVE_KEY) || '[]');
      CLEARED = new Set(arr.filter((n) => typeof n === 'number'));
    } catch (e) { CLEARED = new Set(); }
  }
  function markCleared(i) {
    const before = CLEARED.size;
    CLEARED.add(i);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify([...CLEARED])); } catch (e) { /* 隐私模式忽略 */ }
    if (CLEARED.size !== before) refreshBookCell(i);
  }

  /** 把一关的 cube 摊平成 {rows, cols, at[r][c]=色码|null, colors[]}，图纸/缩略图/备料清单共用 */
  function levelArt(i) {
    const lv = LEVELS[i];
    if (!lv || !lv.cube) return null;
    const rows = lv.cube.length;
    const cols = Math.max(...lv.cube.map((r) => r.length));
    const counts = {};
    const at = [];
    for (let r = 0; r < rows; r++) {
      const line = [];
      for (let c = 0; c < cols; c++) {
        const code = lv.cube[r][c];
        if (code === 7000 || code === undefined || code === null) { line.push(null); continue; }
        line.push(code);
        counts[code] = (counts[code] || 0) + 1;
      }
      at.push(line);
    }
    const colors = Object.keys(counts).map(Number)
      .sort((a, b) => counts[b] - counts[a])
      .map((code) => ({
        code,
        hex: PALETTE[code] || '#9AA0A6',
        mard: (MARD_OF[code] && MARD_OF[code].mard) || String(code),
        count: counts[code],
      }));
    const idx = {};
    colors.forEach((c, n) => { idx[c.code] = n + 1; });   // 图纸上标的 1..N 号
    return {
      rows, cols, at, colors, idx,
      total: colors.reduce((s, c) => s + c.count, 0),
      name: lv.name || '',
    };
  }

  const thumbCache = {};
  function thumbOf(i) {
    if (thumbCache[i] !== undefined) return thumbCache[i];
    const art = levelArt(i);
    if (!art) return (thumbCache[i] = null);
    const N = 132;
    const sc = N / Math.max(art.rows, art.cols);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(art.cols * sc));
    cv.height = Math.max(1, Math.round(art.rows * sc));
    const g = cv.getContext('2d');
    if (!g) return (thumbCache[i] = null);
    for (let r = 0; r < art.rows; r++) {
      for (let c = 0; c < art.cols; c++) {
        const code = art.at[r][c];
        if (code === null) continue;
        g.fillStyle = PALETTE[code] || '#9AA0A6';
        g.fillRect(Math.floor(c * sc), Math.floor(r * sc), Math.ceil(sc), Math.ceil(sc));
      }
    }
    return (thumbCache[i] = cv);
  }

  function artName(i) {
    const lv = LEVELS[i];
    const mini = i < (S.miniCount || 0);
    return mini ? (lv.name || '迷你作品') : `第${i + 1}天 · ${lv.name || '一幅拼豆'}`;
  }

  let bookBuilt = false;
  function bookCat(i) {
    const lv = LEVELS[i] || {};
    if (lv.cat) return lv.cat;
    return i < (S.miniCount || 0) ? '热身' : '作品';
  }
  function buildBook() {
    if (bookBuilt) return;
    bookBuilt = true;
    const grid = el('bookGrid');
    el('bookTotal').textContent = LEVELS.length;
    let lastCat = null;
    for (let i = 0; i < LEVELS.length; i++) {
      const cat = bookCat(i);
      if (cat !== lastCat) {
        lastCat = cat;
        let n = 0;
        for (let k = 0; k < LEVELS.length; k++) if (bookCat(k) === cat) n++;
        const head = document.createElement('div');
        head.className = 'book-cat';
        head.textContent = `${cat} · ${n} 件`;
        grid.appendChild(head);
      }
      const cell = document.createElement('div');
      cell.className = 'book-cell';
      cell.dataset.book = String(i);
      const artBox = document.createElement('div');
      artBox.className = 'art';
      const cv = thumbOf(i);
      if (cv) artBox.appendChild(cv);
      cell.appendChild(artBox);
      const cap = document.createElement('div');
      cap.className = 'cap';
      cap.textContent = artName(i);
      cell.appendChild(cap);
      const lv = LEVELS[i];
      const meta = document.createElement('div');
      meta.className = 'meta';
      const beads = lv.beads || (lv.cube ? lv.cube.flat().filter((c) => c !== 7000).length : 0);
      const cols = lv.colors || (lv.cube ? new Set(lv.cube.flat().filter((c) => c !== 7000)).size : 0);
      meta.textContent = beads ? `${beads} 颗 · ${cols} 色` : '';
      cell.appendChild(meta);
      cell.classList.toggle('locked', !isUnlocked(i));
      grid.appendChild(cell);
    }
    el('bookDone').textContent = [...CLEARED].filter((n) => n < LEVELS.length).length;
  }

  function refreshBookCell(i) {
    if (!bookBuilt) return;
    const cell = el('bookGrid').querySelector(`[data-book="${i}"]`);
    if (cell) {
      cell.classList.toggle('locked', !isUnlocked(i));
      cell.querySelector('.cap').textContent = artName(i);
    }
    const next = el('bookGrid').querySelector(`[data-book="${i + 1}"]`);
    if (next) next.classList.toggle('locked', !isUnlocked(i + 1));
    el('bookDone').textContent = [...CLEARED].filter((n) => n < LEVELS.length).length;
  }

  // 解锁规则：第 1 件默认开，其余要前一天通关；?all=1 全开（调试用）
  let ALL_OPEN = false;
  function isUnlocked(i) {
    if (ALL_OPEN) return true;
    if (i === 0) return true;
    return CLEARED.has(i - 1) || CLEARED.has(i);
  }

  let patternLevel = -1;
  function openPattern(i) {
    const art = levelArt(i);
    if (!art) return;
    const unlocked = isUnlocked(i);
    el('patTitle').textContent = artName(i);
    const info = `${art.cols}×${art.rows} 格 · 共 ${art.total} 颗 · ${art.colors.length} 色`;
    el('patMeta').textContent = unlocked ? info : `${info}（还没入册：通关这件作品后才能保存图纸）`;
    el('patList').innerHTML = '';
    art.colors.forEach((c, n) => {
      const sp = document.createElement('span');
      const dot = document.createElement('i');
      dot.style.background = c.hex;
      sp.appendChild(dot);
      sp.appendChild(document.createTextNode(`${n + 1} · Mard ${c.mard} · ${c.count}颗`));
      el('patList').appendChild(sp);
    });
    drawPatternCanvas(el('patCanvas'), art, { number: true, grid: 22, title: artName(i) });
    patternLevel = i;
    showPanel('panelPattern');
  }

  /** 拼豆图纸：每格填色 + 格内标色表序号 + 5 格一挡的辅助线，和手工图纸一个读法 */
  function drawPatternCanvas(cv, art, opt) {
    const cell = opt.grid || 22;
    const padL = 30, padT = 66, padR = 22;
    const w2 = art.cols * cell, h2 = art.rows * cell;

    // 图例要先量字再排版：12 格的小图纸按固定三列切，色号和颗数会叠在一起
    const meas = document.createElement('canvas').getContext('2d');
    const F_LABEL = '600 11px "PingFang SC",system-ui,sans-serif';
    const F_COUNT = '400 11px "PingFang SC",system-ui,sans-serif';
    let labelW = 0, countW = 0, itemW = 0;
    let legendCols = 1, legendRows = 0, legendW = 0;
    if (opt.legend && art.colors.length) {
      meas.font = F_LABEL;
      art.colors.forEach((c, n) => {
        labelW = Math.max(labelW, meas.measureText(`${n + 1}  Mard ${c.mard}`).width);
      });
      meas.font = F_COUNT;
      const maxCount = art.colors.reduce((m, c) => Math.max(m, c.count), 0);
      countW = meas.measureText(`${maxCount}颗`).width;
      itemW = 20 + labelW + 14 + countW + 10;          // 色块 + 色号 + 间空 + 颗数
      legendCols = clamp(Math.floor(w2 / itemW), 1, 3);
      legendRows = Math.ceil(art.colors.length / legendCols);
      legendW = legendCols * itemW;
    }
    const contentW = Math.max(w2, legendW);
    const padB = legendRows ? legendRows * 20 + 44 : 36;

    cv.width = padL + contentW + padR;
    cv.height = padT + h2 + padB;
    const g = cv.getContext('2d');
    if (!g) return;
    g.fillStyle = '#fffdf8';
    g.fillRect(0, 0, cv.width, cv.height);

    g.fillStyle = '#4a3a2c';
    g.font = '700 17px "PingFang SC","Microsoft YaHei",sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillText(opt.title || art.name || '拼豆图纸', padL, 24);
    g.fillStyle = '#8c7058';
    g.font = '400 12px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText(`${art.cols}×${art.rows} · ${art.total}颗 · ${art.colors.length}色`, padL, 41);

    g.fillStyle = '#f4ece0';
    g.fillRect(padL, padT, w2, h2);

    for (let r = 0; r < art.rows; r++) {
      for (let c = 0; c < art.cols; c++) {
        const code = art.at[r][c];
        if (code === null) continue;
        const hex = PALETTE[code] || '#9AA0A6';
        const x = padL + c * cell, y = padT + r * cell;
        g.fillStyle = hex;
        g.fillRect(x, y, cell, cell);
        if (opt.number && cell >= 14) {
          g.fillStyle = lum(hex) > 0.62 ? 'rgba(50,40,32,.70)' : 'rgba(255,255,255,.88)';
          g.font = `600 ${Math.round(cell * 0.46)}px "PingFang SC",system-ui,sans-serif`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(String(art.idx[code]), x + cell / 2, y + cell / 2 + 0.5);
        }
      }
    }

    if (cell >= 14) {
      g.strokeStyle = 'rgba(120,96,74,.20)';
      g.lineWidth = 1;
      g.beginPath();
      for (let c = 0; c <= art.cols; c++) { g.moveTo(padL + c * cell + .5, padT); g.lineTo(padL + c * cell + .5, padT + h2); }
      for (let r = 0; r <= art.rows; r++) { g.moveTo(padL, padT + r * cell + .5); g.lineTo(padL + w2, padT + r * cell + .5); }
      g.stroke();
    }
    g.strokeStyle = 'rgba(120,96,74,.45)';
    g.lineWidth = 1.4;
    g.beginPath();
    for (let c = 0; c <= art.cols; c += 5) { g.moveTo(padL + c * cell + .5, padT); g.lineTo(padL + c * cell + .5, padT + h2); }
    for (let r = 0; r <= art.rows; r += 5) { g.moveTo(padL, padT + r * cell + .5); g.lineTo(padL + w2, padT + r * cell + .5); }
    g.stroke();
    g.strokeStyle = 'rgba(120,96,74,.55)';
    g.lineWidth = 1.4;
    g.strokeRect(padL + .5, padT + .5, w2, h2);

    g.fillStyle = '#a08a72';
    g.font = '400 10px "PingFang SC",system-ui,sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let c = 0; c < art.cols; c += 5) g.fillText(String(c + 1), padL + c * cell + cell / 2, padT - 12);
    g.textAlign = 'right';
    for (let r = 0; r < art.rows; r += 5) g.fillText(String(r + 1), padL - 7, padT + r * cell + cell / 2);
    g.textAlign = 'left';
    g.fillStyle = '#c0aa92';
    g.fillText('5格一挡 · 格内数字 = 下方色表序号', padL, padT + h2 + 18);

    if (opt.legend) {
      const ly = padT + h2 + 44;
      g.textBaseline = 'middle';
      art.colors.forEach((c, n) => {
        const col = n % legendCols, row = Math.floor(n / legendCols);
        const x = padL + col * itemW, y = ly + row * 20;
        g.fillStyle = c.hex;
        g.fillRect(x, y - 7, 14, 14);
        g.strokeStyle = 'rgba(120,96,74,.35)';
        g.lineWidth = 1;
        g.strokeRect(x + .5, y - 6.5, 13, 13);
        g.fillStyle = '#4a3a2c';
        g.font = F_LABEL;
        g.textAlign = 'left';
        g.fillText(`${n + 1}  Mard ${c.mard}`, x + 20, y);
        g.fillStyle = '#8c7058';
        g.font = F_COUNT;
        g.textAlign = 'right';
        g.fillText(`${c.count}颗`, x + itemW - 6, y);
        g.textAlign = 'left';
      });
    }
  }

  function lum(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g2 = (n >> 8) & 255, b = n & 255;
    return (0.2126 * r + 0.7152 * g2 + 0.0722 * b) / 255;
  }

  function savePattern() {
    const i = patternLevel;
    if (i < 0) return;
    if (!isUnlocked(i)) { toast('先通关这件，图纸才给你带走'); return; }
    Ads.show('pattern', (ok, why) => {
      // 广告没拉起来就白给，别让按钮变成死键
      if (!ok && (why === 'error' || why === 'load-fail')) {
        toast('广告没拉到，这次白给');
        downloadPattern(i);
        return;
      }
      if (!ok) { toast('看完广告才给存图纸'); return; }
      downloadPattern(i);
    });
  }

  function restartByAd() {
    Ads.show('restart', (ok, why) => {
      if (!ok && (why === 'error' || why === 'load-fail')) {
        toast('广告没拉到，这次免费重开');
        loadLevel(levelIndex);
        return;
      }
      if (!ok) { toast('取消了，接着拆'); return; }
      loadLevel(levelIndex);
    });
  }

  function downloadPattern(i) {
    const art = levelArt(i);
    const cell = Math.max(art.cols, art.rows) > 56 ? 16 : 24;
    const cv = document.createElement('canvas');
    drawPatternCanvas(cv, art, { number: true, grid: cell, legend: true, title: artName(i) });
    let url = '';
    try { url = cv.toDataURL('image/png'); } catch (e) { url = ''; }
    if (!url) { toast('图纸太大，先截屏也行'); return; }
    const a = document.createElement('a');
    a.href = url;
    a.download = `拼豆图纸_${i + 1}_${(art.name || '作品').replace(/[\\/:*?"<>|]/g, '')}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast('图纸已存到下载文件夹');
    sfx('win', 0.4);
  }

  function openBom() {
    const i = patternLevel;
    if (i < 0) return;
    const art = levelArt(i);
    el('bomHead').textContent = `${artName(i)} · ${art.cols}×${art.rows} · 共 ${art.total} 颗 · ${art.colors.length} 色`
      + (isUnlocked(i) ? '' : '（未入册，清单仅供参考）');
    el('bomList').innerHTML = '';
    art.colors.forEach((c, n) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `<span>${n + 1}. Mard ${c.mard} <i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${c.hex};vertical-align:-1px"></i></span><b>${c.count} 颗</b>`;
      el('bomList').appendChild(row);
    });
    showPanel('panelBom');
  }

  function copyBom() {
    const i = patternLevel;
    if (i < 0) return;
    const art = levelArt(i);
    const lines = [`${artName(i)}（${art.cols}×${art.rows}，共 ${art.total} 颗，${art.colors.length} 色）`];
    art.colors.forEach((c, n) => lines.push(`${n + 1}. Mard ${c.mard} ${c.hex}  ${c.count} 颗`));
    const text = lines.join('\n');
    const done = () => toast('清单已复制');
    try {
      navigator.clipboard.writeText(text).then(done).catch(() => toast('复制失败，手动全选吧'));
    } catch (e) { toast('复制失败，手动全选吧'); }
  }

  // ---------------- 广告位（激励视频） ----------------
  /**
   * 上架后接微信流量主：wx.createRewardedVideoAd({ adUnitId })。
   * 网页里没有激励视频，改用 #adMock 占位层模拟一遍：3 秒倒计时走完才算看完，
   * 中途点「跳过」不发奖励。上线只需要把 adUnit 换成真 adUnitId。
   */
  const Ads = {
    adUnit: {
      revive: 'adunit-xxxxxxxxxxxx',
      slot: 'adunit-xxxxxxxxxxxx',
      restart: 'adunit-xxxxxxxxxxxx',
      pattern: 'adunit-xxxxxxxxxxxx',
      refresh: 'adunit-xxxxxxxxxxxx',
      speed: 'adunit-xxxxxxxxxxxx',
      shop: 'adunit-xxxxxxxxxxxx',
    },
    names: {
      revive: '加两块站台',
      slot: '解锁最后一块站台',
      restart: '重开这一关',
      pattern: '保存这张图纸',
      refresh: '换一批班车',
      speed: '手速升一级',
      shop: '小店抽奖',
    },
    videos: {},
    mockTimer: 0,
    ready() { return typeof window !== 'undefined' && window.wx && window.wx.createRewardedVideoAd; },
    showMock(scene, cb) {
      const mask = el('adMock'), btn = el('adMockBtn'), skip = el('adMockSkip'), num = el('adMockNum');
      let n = 3;
      el('adMockName').textContent = this.names[scene] || '广告位';
      num.textContent = n;
      btn.disabled = true;
      btn.textContent = '广告播放中…';
      mask.classList.add('show');
      clearInterval(this.mockTimer);
      this.mockTimer = setInterval(() => {
        n--;
        num.textContent = n > 0 ? n : 0;
        if (n <= 0) {
          clearInterval(this.mockTimer);
          btn.disabled = false;
          btn.textContent = '关闭 · 领奖励';
        }
      }, 1000);
      btn.onclick = () => {
        if (n > 0) return;
        mask.classList.remove('show');
        btn.onclick = null;
        skip.onclick = null;
        cb(true, 'mock');
      };
      skip.onclick = () => {
        clearInterval(this.mockTimer);
        mask.classList.remove('show');
        btn.onclick = null;
        skip.onclick = null;
        cb(false, 'closed');
      };
    },
    show(scene, cb) {
      if (!this.ready()) { this.showMock(scene, cb); return; }
      const id = this.adUnit[scene] || this.adUnit.revive;
      let ad = this.videos[id];
      if (!ad) {
        ad = this.videos[id] = window.wx.createRewardedVideoAd({ adUnitId: id });
        ad.onError(() => cb(false, 'error'));
      }
      const once = (res) => {
        ad.offClose(once);
        cb(!!(res && (res.isEnded === undefined || res.isEnded)), 'closed');
      };
      ad.onClose(once);
      ad.show().catch(() => ad.load().then(() => ad.show()).catch(() => cb(false, 'load-fail')));
    },
  };

  function reviveByAd() {
    Ads.show('revive', (ok) => {
      if (!ok) { toast('取消了，不给补'); return; }
      if (S.status !== 'lose') return;
      S.slotN = (S.slotN || CFG.slots) + 2;
      relayoutSlots();
      while (S.slots.length < S.slotN) S.slots.push(null);
      S.status = 'play';
      S.adRevived = true;
      hidePanel('panelEnd');
      toast('多了两块站台，接着拆');
      updateHud();
    });
  }

  // ---------------- 循环 ----------------
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  function simulate(seconds) {
    const step = 1 / 60;
    let retryT = 0;
    for (let t = 0; t < seconds && S.status === 'play'; t += step) {
      const free = S.slots.findIndex((s) => s === null);
      // 机器玩家：只点"现在就有同色豆露在外面"的车头，没有就空着等
      if (free >= 0) {
        const expo = S.exposedByColor || {};
        for (let i = 0; i < S.laneN; i++) {
          const line = S.lanes[i];
          if (!line || !line.length) continue;
          if (expo[line[0].color] > 0) { parkCar(i); break; }
        }
      }
      update(step);
      // 站台被"等"的老车占久了就退一辆回本列车尾，腾位置等对的车
      retryT += step;
      if (retryT >= 0.2) {
        retryT = 0;
        let worst = -1, worstT = 1.2;
        S.slots.forEach((c, i) => {
          if (c && c.wait && (c.waitT || 0) > worstT) { worstT = c.waitT; worst = i; }
        });
        if (worst >= 0) abortCar(worst);
      }
    }
    draw();
    // 板上真正还剩多少颗（用来抓计数漂移）
    let board = 0;
    const leftByColor = {};
    const st = { free: 0, flying: 0, gone: 0, empty: 0 };
    for (let r = 0; r < S.rows; r++) {
      for (let c = 0; c < S.cols; c++) {
        const b = S.bead[r][c];
        if (b === 0) { st.free++; board++; leftByColor[S.cells[r][c]] = (leftByColor[S.cells[r][c]] || 0) + 1; }
        else if (b === 1) st.flying++;
        else if (b === 2) st.gone++;
        else st.empty++;
      }
    }
    return {
      status: S.status,
      pct: Math.round((S.total - S.remain) / S.total * 100),
      remain: S.remain,
      total: S.total,
      board,
      st,
      leftByColor,
      exposed: S.exposedByColor || {},
      waitSlots: S.slots.map((c) => (c ? `${c.color}${c.wait ? '等' : ''}` : null)),
      queue: laneCount(),
      slots: S.slots.map((c) => (c ? c.need : null)),
    };
  }

  // ---------------- 启动 ----------------
  async function boot() {
    fit();
    const [pal, lv, mini, mard, mardMap] = await Promise.all([
      fetch('data/palette.json').then((r) => r.json()),
      // ?data=clean 用去噪版关卡（碎色并到主色），默认原样
      fetch(`data/${/[?&]data=clean/.test(location.search) ? 'levels-clean' : 'levels'}.json`)
        .then((r) => r.json()),
      fetch('data/mini-levels.json').then((r) => r.json()).catch(() => []),
      fetch('data/palette-mard291.json').then((r) => r.json()).catch(() => []),
      fetch('data/bead-mard-map.json').then((r) => r.json()).catch(() => ({})),
    ]);
    PALETTE = pal;
    MARD291 = mard;
    MARD_OF = mardMap || {};
    // 小作品（钥匙扣 / 冰箱贴）排在最前面当热身，然后是大幅作品
    LEVELS = [...mini, ...lv];
    S.miniCount = mini.length;
    loadProgress();
    loadSave2();
    applySkin(SAVE.skin);
    applySpeed();
    buildLevelGrid();
    loadLevel(0);

    const m = location.search;
    const skinM = m.match(/[?&]skin=([a-z]+)/);
    if (skinM && SKINS.some((s) => s.key === skinM[1])) { applySkin(skinM[1]); }
    if (/[?&]all=1/.test(m)) ALL_OPEN = true;
    const lvMatch = m.match(/[?&]lv=(\d+)/);
    if (lvMatch) loadLevel(Number(lvMatch[1]) - 1);
    if (/[?&]demo=1/.test(m)) for (let i = 0; i < (S.slotN || CFG.slots); i++) parkCar(0);
    const sim = m.match(/[?&]sim=(\d+)/);
    if (sim) {
      const r = simulate(Number(sim[1]));
      document.title = `SIM lv${levelIndex + 1} ${r.status} ${r.pct}% left=${r.remain} q=${r.queue} slots=${r.slots}`;
      document.__simDetail = r;
    }
    if (/[?&]book=1/.test(m)) showPanel('panelBook');
    if (/[?&]spd=1/.test(m)) { refreshSpeedPanel(); showPanel('panelSpeed'); }
    if (/[?&]shop=1/.test(m)) { buildShop(); showPanel('panelShop'); }
    const pat = m.match(/[?&]pat=(\d+)/);
    if (pat) openPattern(clamp(Number(pat[1]) - 1, 0, LEVELS.length - 1));
    if (/[?&]dbg=1/.test(m)) {
      const a0 = levelArt(0), a1 = levelArt(20);
      toast(`A r${a0.rows} c${a0.cols} t${a0.total} | B r${a1.rows} c${a1.cols} t${a1.total}`, 60000);
    }
    if (/[?&]bench=1/.test(m)) {
      // 调试用：连画 240 帧量单帧绘制耗时。先空跑一次把离屏层建起来，别把建层算进去
      const N = 240;
      draw();
      const t0 = performance.now();
      for (let i = 0; i < N; i++) draw();
      const ms = (performance.now() - t0) / N;
      // 顺便数一帧对 canvas 发了多少次调用：耗时会被浏览器/虚拟时钟影响，次数是死的
      const proto = CanvasRenderingContext2D.prototype;
      const names = ['beginPath', 'moveTo', 'lineTo', 'arc', 'arcTo', 'bezierCurveTo', 'fill', 'stroke',
        'fillRect', 'strokeRect', 'clearRect', 'drawImage', 'createLinearGradient', 'createRadialGradient',
        'save', 'restore', 'fillText', 'clip', 'translate', 'scale', 'rotate'];
      const saved = {}, cnt = {};
      let total = 0;
      names.forEach((n) => { saved[n] = proto[n]; });
      names.forEach((n) => { proto[n] = function (...a) { cnt[n] = (cnt[n] || 0) + 1; total++; return saved[n].apply(this, a); }; });
      draw();
      names.forEach((n) => { proto[n] = saved[n]; });
      const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 5)
        .map((k) => `${k} ${cnt[k]}`).join('  ');
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;gap:18px;align-items:center;justify-content:center;background:#101418;color:#7dff9b;font:800 40px/1.5 monospace;text-align:center;white-space:pre;padding:24px';
      d.textContent = `${ms.toFixed(2)} ms/frame\ncalls/frame: ${total}\n${top}`;
      document.body.appendChild(d);
      document.title = `BENCH ${ms.toFixed(2)}ms calls${total}`;
    }
    // 音频：先试自动起播，被浏览器拦就等第一次点击解锁
    if (window.DDSfx) {
      window.DDSfx.start();
      const snd = el('btnSnd');
      if (snd) {
        const syncSnd = () => { snd.classList.toggle('off', window.DDSfx.isMuted()); };
        syncSnd();
        snd.addEventListener('click', (e) => {
          e.stopPropagation();
          window.DDSfx.start();
          window.DDSfx.toggleMute();
          syncSnd();
        });
      }
    }
    const sp = el('splash');
    if (sp) { sp.classList.add('hide'); setTimeout(() => sp.remove(), 400); }
    requestAnimationFrame(loop);
  }

  boot();
})();
