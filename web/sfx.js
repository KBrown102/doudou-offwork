/* 豆豆下班了 · 程序化音效与背景音乐
 * 全部由 Web Audio 实时合成，不加载任何音频文件。
 * 对外接口挂在 window.DDSfx 上：
 *   play(name, vol)     播放音效
 *   setIntensity(0..1)  根据关卡进度切背景乐的声部层
 *   toggleMute()        静音开/关，返回新的静音状态
 *   start()             首次用户手势里调用，解锁音频并起 BGM
 */
(function () {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) {
    window.DDSfx = {
      play() {}, setIntensity() {}, toggleMute() { return false; },
      start() {}, isMuted() { return true; }, available: false
    };
    return;
  }

  let ctx = null, master, sfxBus, bgmBus, noiseBuf;
  let muted = false, started = false;

  function ensure() {
    if (ctx) return ctx;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(ctx.destination);

    sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.85;
    sfxBus.connect(master);

    bgmBus = ctx.createGain();
    bgmBus.gain.value = 0;
    bgmBus.connect(master);

    const len = Math.floor(ctx.sampleRate * 1.2);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  // ---------- 合成原语 ----------
  // freq 从 f0 滑到 f1；f1 为 null 时保持 f0
  function osc(t0, opt) {
    const o = ctx.createOscillator();
    o.type = opt.type || 'sine';
    o.frequency.setValueAtTime(opt.f0, t0);
    if (opt.f1 != null && opt.f1 !== opt.f0) {
      if (opt.exp === false) o.frequency.linearRampToValueAtTime(opt.f1, t0 + opt.dur);
      else o.frequency.exponentialRampToValueAtTime(Math.max(20, opt.f1), t0 + opt.dur);
    }
    const g = ctx.createGain();
    const peak = opt.gain == null ? 0.2 : opt.gain;
    const atk = opt.attack == null ? 0.006 : opt.attack;
    const rel = opt.dur;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + rel);

    let node = g;
    if (opt.filter) {
      const bq = ctx.createBiquadFilter();
      bq.type = opt.filter;
      bq.frequency.setValueAtTime(opt.cutoff || 1200, t0);
      if (opt.cutoff1) bq.frequency.exponentialRampToValueAtTime(Math.max(60, opt.cutoff1), t0 + opt.dur);
      bq.Q.value = opt.q || 1;
      g.connect(bq);
      node = bq;
    }
    o.connect(g);
    node.connect(opt.bus || sfxBus);
    o.start(t0);
    o.stop(t0 + rel + 0.02);
    return o;
  }

  function noise(t0, opt) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.playbackRate.value = opt.rate || 1;
    const bq = ctx.createBiquadFilter();
    bq.type = opt.filter || 'bandpass';
    bq.frequency.setValueAtTime(opt.f0 || 2400, t0);
    if (opt.f1) bq.frequency.exponentialRampToValueAtTime(Math.max(60, opt.f1), t0 + opt.dur);
    bq.Q.value = opt.q || 1.2;
    const g = ctx.createGain();
    const peak = opt.gain == null ? 0.15 : opt.gain;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + (opt.attack || 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opt.dur);
    src.connect(bq); bq.connect(g); g.connect(opt.bus || sfxBus);
    src.start(t0, Math.random() * 0.6, opt.dur + 0.05);
  }

  function bell(t0, freq, dur, gain) {
    osc(t0, { type: 'sine', f0: freq, dur, gain: gain * 0.7, attack: 0.004 });
    osc(t0, { type: 'sine', f0: freq * 2.02, dur: dur * 0.6, gain: gain * 0.28, attack: 0.004 });
    osc(t0, { type: 'sine', f0: freq * 3.01, dur: dur * 0.35, gain: gain * 0.12, attack: 0.004 });
  }

  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // ---------- 音效配方 ----------
  const RECIPES = {
    // UI 点击
    click(t) {
      osc(t, { type: 'triangle', f0: 1180, f1: 780, dur: 0.055, gain: 0.16 });
      noise(t, { f0: 3200, dur: 0.03, gain: 0.05, q: 2 });
    },
    tap(t) {
      osc(t, { type: 'square', f0: 900, f1: 700, dur: 0.035, gain: 0.08, filter: 'lowpass', cutoff: 2600 });
    },
    // 珠子落格
    pop(t) {
      osc(t, { type: 'sine', f0: 520, f1: 1040, dur: 0.085, gain: 0.2 });
      noise(t, { f0: 4200, f1: 2600, dur: 0.04, gain: 0.06, q: 2.4 });
    },
    // 珠子进盒
    drop(t) {
      osc(t, { type: 'sine', f0: 320, f1: 150, dur: 0.09, gain: 0.18 });
      noise(t, { f0: 1600, f1: 700, dur: 0.07, gain: 0.05, q: 1.6 });
    },
    // 选中料盒
    select(t) {
      osc(t, { type: 'triangle', f0: 660, dur: 0.07, gain: 0.14 });
      osc(t, { type: 'sine', f0: 1320, dur: 0.05, gain: 0.07 });
    },
    // 车队发车
    car_away(t) {
      osc(t, { type: 'sawtooth', f0: 210, f1: 70, dur: 0.42, gain: 0.1, filter: 'lowpass', cutoff: 1400, cutoff1: 500 });
      noise(t, { f0: 900, f1: 260, dur: 0.4, gain: 0.06, q: 1 });
    },
    // 一整张图案拼完
    pindou_complete(t) {
      bell(t, mtof(72), 0.5, 0.16);
      bell(t + 0.11, mtof(76), 0.5, 0.15);
      bell(t + 0.22, mtof(79), 0.7, 0.16);
    },
    // 过关
    win(t) {
      const notes = [72, 76, 79, 84];
      notes.forEach((m, i) => bell(t + i * 0.085, mtof(m), 0.55, 0.15));
      bell(t + 0.42, mtof(88), 1.1, 0.13);
      noise(t + 0.34, { f0: 6000, f1: 3000, dur: 0.5, gain: 0.04, q: 1.5 });
    },
    // 失败
    lose(t) {
      osc(t, { type: 'triangle', f0: mtof(64), f1: mtof(62), dur: 0.28, gain: 0.16 });
      osc(t + 0.16, { type: 'triangle', f0: mtof(60), f1: mtof(57), dur: 0.5, gain: 0.15, filter: 'lowpass', cutoff: 1600, cutoff1: 600 });
    },
    // 换班车 / 洗牌
    refresh(t) {
      noise(t, { f0: 700, f1: 3200, dur: 0.22, gain: 0.07, q: 1.1 });
      osc(t, { type: 'triangle', f0: 440, f1: 880, dur: 0.18, gain: 0.08 });
    },
    // 手速升级
    speed_up(t) {
      osc(t, { type: 'sawtooth', f0: 240, f1: 960, dur: 0.26, gain: 0.1, filter: 'lowpass', cutoff: 1200, cutoff1: 3200 });
      bell(t + 0.2, mtof(79), 0.4, 0.12);
    },
    // 小店购买
    coin(t) {
      osc(t, { type: 'sine', f0: mtof(84), dur: 0.07, gain: 0.14 });
      osc(t + 0.06, { type: 'sine', f0: mtof(88), dur: 0.22, gain: 0.13 });
    },
    // 无效操作
    error(t) {
      osc(t, { type: 'square', f0: 220, dur: 0.09, gain: 0.09, filter: 'lowpass', cutoff: 900 });
      osc(t + 0.1, { type: 'square', f0: 180, dur: 0.12, gain: 0.09, filter: 'lowpass', cutoff: 800 });
    },
    // 解锁新料盒
    unlock(t) {
      osc(t, { type: 'triangle', f0: mtof(67), dur: 0.12, gain: 0.1 });
      osc(t + 0.09, { type: 'triangle', f0: mtof(71), dur: 0.12, gain: 0.1 });
      osc(t + 0.18, { type: 'triangle', f0: mtof(74), dur: 0.25, gain: 0.1 });
    },
    // 里程碑
    milestone(t) {
      bell(t, mtof(79), 0.8, 0.14);
      bell(t + 0.15, mtof(84), 1.0, 0.12);
    },
    // 翻页 / 面板开合
    page(t) {
      noise(t, { f0: 2600, f1: 900, dur: 0.13, gain: 0.06, q: 1.4 });
    },
    // 格子擦除
    clear(t) {
      noise(t, { f0: 3600, f1: 900, dur: 0.16, gain: 0.07, q: 1.2 });
    },
    // 轻敲（节拍类）
    tick(t) {
      noise(t, { f0: 5200, f1: 3400, dur: 0.025, gain: 0.05, q: 3 });
    },
    // 飞行动画
    whoosh(t) {
      noise(t, { f0: 1200, f1: 240, dur: 0.2, gain: 0.05, q: 0.9 });
    },
    // 星星 / 收藏
    star(t) {
      bell(t, mtof(91), 0.4, 0.1);
      bell(t + 0.1, mtof(95), 0.5, 0.08);
    }
  };

  const ALIAS = {
    'win': 'win', 'lose': 'lose', 'pop': 'pop', 'click': 'click',
    'car_away': 'car_away', 'pindou_complete': 'pindou_complete',
    'refresh': 'refresh', 'speed_up': 'speed_up'
  };

  function play(name, vol) {
    // 音频还没在用户手势里解锁时完全不出声：既不建上下文也不唤醒，
    // 否则每次音效都会往控制台刷一条 "AudioContext was not allowed to start"。
    if (!ctx || muted || ctx.state !== 'running') return;
    const recipe = RECIPES[name] || RECIPES[ALIAS[name]] || RECIPES.click;
    const t = ctx.currentTime + 0.001;
    try {
      recipe(t);
    } catch (e) { /* 忽略 */ }
    // 用 vol 对比默认强度
    if (vol != null && Math.abs(vol - 0.45) > 0.001) {
      // 已合成的音不做回溯，改用总线快速起落近似
      const g = sfxBus.gain;
      const now = ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(0.85 * (0.4 + vol), now);
      g.setTargetAtTime(0.85, now + 0.05, 0.2);
    }
  }

  // ---------- 背景音乐 ----------
  // C 大调 92 BPM，8 小节循环：C Am F G C Am Dm G
  const BPM = 92;
  const STEP = 60 / BPM / 4;      // 十六分音符
  const STEPS_PER_BAR = 16;
  const BARS = 8;
  const CHORDS = [
    { pad: [60, 64, 67], root: 48 },   // C
    { pad: [57, 60, 64], root: 45 },   // Am
    { pad: [53, 57, 60], root: 41 },   // F
    { pad: [55, 59, 62], root: 43 },   // G
    { pad: [60, 64, 67], root: 48 },   // C
    { pad: [57, 60, 64], root: 45 },   // Am
    { pad: [50, 53, 57], root: 38 },   // Dm
    { pad: [55, 59, 62], root: 43 }    // G
  ];
  // 第五到第八小节给一句旋律
  const LEAD = [
    null, null, null, null,
    [72, null, 76, 79, null, 76, 72, null, 74, null, 76, null, 79, null, null, null],
    [77, null, 81, 84, null, 81, 77, null, 76, null, 72, null, 69, null, null, null],
    [74, null, 77, 81, null, 77, 74, null, 72, null, 69, null, 74, null, null, null],
    [76, null, 74, 71, null, 74, null, 76, null, 74, null, 71, null, null, null, null]
  ];

  const layerGain = {};
  let layerTarget = { pad: 1, drums: 0, bass: 0, arp: 0, lead: 0 };
  let curIntensity = 0.2, stepIndex = 0, nextStepTime = 0, timer = null;

  function initLayers() {
    ['pad', 'drums', 'bass', 'arp', 'lead'].forEach((k) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(bgmBus);
      layerGain[k] = g;
    });
  }

  function playStep(localStep, t) {
    const bar = Math.floor(localStep / STEPS_PER_BAR) % BARS;
    const s = localStep % STEPS_PER_BAR;
    const ch = CHORDS[bar];

    // 铺底：每小节开头一个长和弦
    if (s === 0 && layerTarget.pad > 0) {
      ch.pad.forEach((m, i) => {
        osc(t, {
          type: 'triangle', f0: mtof(m), dur: STEP * STEPS_PER_BAR * 0.94,
          gain: 0.028, attack: 0.28, bus: layerGain.pad,
          filter: 'lowpass', cutoff: 1800
        });
        osc(t, {
          type: 'sine', f0: mtof(m - 12), dur: STEP * STEPS_PER_BAR * 0.94,
          gain: 0.02, attack: 0.3, bus: layerGain.pad
        });
      });
    }

    if (layerTarget.drums > 0) {
      if (s === 0 || s === 8) {
        osc(t, {
          type: 'sine', f0: 120, f1: 46, dur: 0.19, gain: 0.1,
          bus: layerGain.drums, filter: 'lowpass', cutoff: 220
        });
      }
      if (s === 4 || s === 12) {
        noise(t, { f0: 2200, f1: 900, dur: 0.11, gain: 0.035, q: 1.1, bus: layerGain.drums });
      }
      if (s % 2 === 1) {
        noise(t, { f0: 7000, dur: 0.02, gain: 0.014, q: 4, bus: layerGain.drums });
      }
    }

    if (layerTarget.bass > 0 && (s === 0 || s === 6 || s === 10 || s === 14)) {
      const m = ch.root + (s === 10 ? 7 : 0);
      osc(t, {
        type: 'sine', f0: mtof(m), dur: STEP * 2.4, gain: 0.075,
        attack: 0.02, bus: layerGain.bass, filter: 'lowpass', cutoff: 520
      });
    }

    if (layerTarget.arp > 0 && s % 2 === 0) {
      const order = [ch.pad[0], ch.pad[1], ch.pad[2], ch.pad[1]];
      const m = order[(s / 2) % 4] + 12;
      osc(t, {
        type: 'triangle', f0: mtof(m), dur: STEP * 1.6, gain: 0.032,
        attack: 0.004, bus: layerGain.arp, filter: 'lowpass', cutoff: 3400
      });
    }

    if (layerTarget.lead > 0 && LEAD[bar]) {
      const m = LEAD[bar][s];
      if (m) {
        osc(t, {
          type: 'sine', f0: mtof(m), dur: STEP * 2.2, gain: 0.05,
          attack: 0.02, bus: layerGain.lead
        });
        osc(t, { type: 'sine', f0: mtof(m + 12), dur: STEP * 1.4, gain: 0.014, attack: 0.02, bus: layerGain.lead });
      }
    }
  }

  function scheduler() {
    const now = ctx.currentTime;
    while (nextStepTime < now + 0.32) {
      const local = stepIndex % (STEPS_PER_BAR * BARS);
      playStep(local, nextStepTime);
      nextStepTime += STEP;
      stepIndex++;
    }
  }

  function startBgm() {
    if (!ctx || timer) return;
    initLayers();
    stepIndex = 0;
    nextStepTime = ctx.currentTime + 0.12;
    timer = setInterval(scheduler, 110);
    bgmBus.gain.cancelScheduledValues(ctx.currentTime);
    bgmBus.gain.setValueAtTime(0.0001, ctx.currentTime);
    bgmBus.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + 1.2);
    applyLayers();
  }

  function applyLayers() {
    const i = curIntensity;
    layerTarget = {
      pad: 1,
      drums: i > 0.12 ? 1 : 0,
      bass: i > 0.32 ? 1 : 0,
      arp: i > 0.5 ? 1 : 0,
      lead: i > 0.72 ? 1 : 0
    };
    if (!ctx) return;
    const now = ctx.currentTime;
    Object.keys(layerTarget).forEach((k) => {
      const g = layerGain[k];
      if (!g) return;
      g.gain.setTargetAtTime(layerTarget[k], now, 0.9);
    });
  }

  function setIntensity(v) {
    const nv = Math.max(0, Math.min(1, v));
    if (Math.abs(nv - curIntensity) < 0.02) return;
    curIntensity = nv;
    applyLayers();
  }

  let armed = false;

  function hasGesture() {
    const ua = navigator.userActivation;
    // 老浏览器没有 userActivation：退化成“调用过就算”，交给 resume 去失败
    return ua ? ua.hasBeenActive : started;
  }

  function armUnlock() {
    if (armed) return;
    armed = true;
    const onGesture = () => {
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('touchstart', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
      armed = false;
      try { unlockNow(); } catch (e) { /* 忽略 */ }
    };
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('touchstart', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
  }

  function unlockNow() {
    const c = ensure();
    started = true;
    const begin = () => { try { if (!timer) startBgm(); } catch (e) { /* 忽略 */ } };
    if (c.state === 'running') { begin(); return; }
    // 只唤醒一次：被自动播放策略拦住就安静地不出声，不反复 resume 刷警告
    c.resume().then(begin).catch(() => {});
  }

  function start() {
    try {
      if (ctx && ctx.state === 'running') { started = true; if (!timer) startBgm(); return; }
      // AudioContext 必须在用户手势里创建，页面一加载就建会触发自动播放警告
      if (!hasGesture()) { armUnlock(); return; }
      unlockNow();
    } catch (e) { /* 无音频设备时静默降级 */ }
  }

  function toggleMute() {
    try {
      ensure();
      muted = !muted;
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(muted ? 0 : 0.9, now, 0.06);
      try { localStorage.setItem('dd_snd_off', muted ? '1' : '0'); } catch (e) {}
      if (!muted && !timer) startBgm();
    } catch (e) { /* 忽略 */ }
    return muted;
  }

  try { muted = localStorage.getItem('dd_snd_off') === '1'; } catch (e) {}

  window.DDSfx = {
    play, setIntensity, toggleMute, start,
    isMuted() { return muted; },
    state() { return ctx ? ctx.state : 'none'; },
    debug() { return { ctx: ctx ? ctx.state : 'none', bgm: !!timer, step: stepIndex, intensity: curIntensity, layers: layerTarget }; },
    available: true
  };
})();
