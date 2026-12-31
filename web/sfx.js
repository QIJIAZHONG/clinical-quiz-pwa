/* 临床题库 · 界面音效引擎（纯 WebAudio 合成，无外部音频文件）
   设计目标：轻、暖、不打扰。仅在用户可听且设置开启时播放；首次交互自动解锁。 */
(() => {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx = null, master = null, unlocked = false;
  let enabled = true;
  const lastPlay = {};
  const isOn = () => enabled && document.body.dataset.sound !== 'off';

  function ensure() {
    if (!AC) return null;
    try {
      if (!ctx) {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.5;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (_) { return null; }
    return ctx;
  }
  function unlock() {
    if (unlocked) return;
    const c = ensure();
    if (!c) return;
    unlocked = true;
    try {
      const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource();
      s.buffer = b; s.connect(c.destination); s.start(0);
    } catch (_) {}
  }
  // 首屏渲染完成后再空闲初始化音频上下文，避免首次点击时同步构造造成约 50–80ms 卡顿。
  function warmup() {
    if (!AC || ctx || !isOn()) return;
    const run = () => { if (!ctx && isOn()) ensure(); };
    if (window.requestIdleCallback) window.requestIdleCallback(run, {timeout: 2200});
    else setTimeout(run, 900);
  }
  if (document.readyState === 'complete') setTimeout(warmup, 300);
  else window.addEventListener('load', () => setTimeout(warmup, 300), {once:true});

  // 单个正弦/三角音：带柔和起音与指数衰减
  function tone(c, t, freq, dur, opt) {
    opt = opt || {};
    const o = c.createOscillator(), g = c.createGain();
    o.type = opt.type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (opt.to) o.frequency.exponentialRampToValueAtTime(Math.max(20, opt.to), t + dur * (opt.glide || 0.9));
    const v = (opt.vol == null ? 0.22 : opt.vol);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + (opt.attack || 0.012));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (opt.harmonic) {
      // 加一点八度泛音，听感更清亮而不刺耳
      const o2 = c.createOscillator(), g2 = c.createGain();
      o2.type = 'sine'; o2.frequency.setValueAtTime(freq * 2, t);
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(v * 0.16, t + 0.02);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.7);
      o2.connect(g2); g2.connect(master);
      o2.start(t); o2.stop(t + dur + 0.05);
    }
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // 轻噪声：翻页/气流感
  function noise(c, t, dur, vol, freq, q) {
    try {
      const len = Math.max(1, Math.floor(c.sampleRate * dur));
      const buf = c.createBuffer(1, len, c.sampleRate), data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource(); src.buffer = buf;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq || 1400; bp.Q.value = q || 0.9;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(bp); bp.connect(g); g.connect(master);
      src.start(t); src.stop(t + dur + 0.03);
    } catch (_) {}
  }

  const SCORES = {
    tap: (c, t) => { tone(c, t, 620, 0.07, {type:'sine', vol:0.12, to:540}); },
    toggle: (c, t) => { tone(c, t, 780, 0.055, {type:'triangle', vol:0.09, to:900}); },
    tab: (c, t) => { tone(c, t, 520, 0.08, {type:'sine', vol:0.1, to:600}); },
    flip: (c, t) => { noise(c, t, 0.16, 0.07, 1300, 0.7); tone(c, t, 360, 0.1, {type:'sine', vol:0.05, to:300}); },
    flipBack: (c, t) => { noise(c, t, 0.15, 0.06, 1000, 0.7); tone(c, t, 300, 0.1, {type:'sine', vol:0.05, to:340}); },
    bookmark: (c, t) => {
      tone(c, t, 880, 0.16, {type:'sine', vol:0.14, harmonic:true});
      tone(c, t + 0.06, 1174.7, 0.22, {type:'sine', vol:0.1, harmonic:true});
    },
    unbookmark: (c, t) => { tone(c, t, 700, 0.12, {type:'sine', vol:0.09, to:520}); },
    open: (c, t) => { tone(c, t, 440, 0.14, {type:'sine', vol:0.09, to:660}); noise(c, t, 0.12, 0.035, 2200, 1); },
    close: (c, t) => { tone(c, t, 560, 0.12, {type:'sine', vol:0.08, to:360}); },
    kp: (c, t) => {
      // 知识点：清脆的小三音上行 + 一点星点感
      tone(c, t, 659.25, 0.16, {type:'sine', vol:0.11, harmonic:true});
      tone(c, t + 0.065, 830.6, 0.18, {type:'sine', vol:0.1, harmonic:true});
      tone(c, t + 0.13, 987.77, 0.28, {type:'sine', vol:0.09, harmonic:true});
      noise(c, t, 0.18, 0.025, 3200, 1.4);
    },
    correct: (c, t) => {
      // 大调分解和弦：明亮但克制
      tone(c, t, 523.25, 0.2, {type:'sine', vol:0.16, harmonic:true});
      tone(c, t + 0.085, 659.25, 0.22, {type:'sine', vol:0.15, harmonic:true});
      tone(c, t + 0.17, 783.99, 0.34, {type:'sine', vol:0.16, harmonic:true});
      tone(c, t + 0.25, 1046.5, 0.42, {type:'sine', vol:0.08});
    },
    wrong: (c, t) => {
      // 柔和下行小二度：提示而不惩罚
      tone(c, t, 392, 0.2, {type:'sine', vol:0.14, to:370, glide:0.8});
      tone(c, t + 0.11, 311.13, 0.34, {type:'sine', vol:0.13, to:293.66, glide:0.85});
      noise(c, t, 0.09, 0.03, 500, 0.8);
    },
    complete: (c, t) => {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(c, t + i * 0.075, f, 0.36, {type:'sine', vol:0.12 - i * 0.012, harmonic: i < 3}));
    },
    start: (c, t) => {
      tone(c, t, 392, 0.18, {type:'sine', vol:0.11, harmonic:true});
      tone(c, t + 0.09, 587.33, 0.3, {type:'sine', vol:0.12, harmonic:true});
    },
    intro: (c, t) => {
      // 开屏：线条绘制的空灵三音 + 轻微气息
      noise(c, t, 0.5, 0.035, 2400, 1.2);
      tone(c, t + 0.05, 392, 0.7, {type:'sine', vol:0.1, harmonic:true});
      tone(c, t + 0.55, 523.25, 0.8, {type:'sine', vol:0.1, harmonic:true});
      tone(c, t + 1.05, 659.25, 1.5, {type:'sine', vol:0.11, harmonic:true});
    }
  };

  function play(name, allow) {
    try {
      if (!isOn()) return;
      if (allow === false) return;
      const now = performance.now();
      if (lastPlay[name] && now - lastPlay[name] < 45) return;
      lastPlay[name] = now;
      const c = ensure(); if (!c) return;
      const fn = SCORES[name]; if (!fn) return;
      fn(c, c.currentTime + 0.012);
    } catch (_) {}
  }

  window.ClinicalSFX = {
    play,
    unlock,
    setEnabled(v) { enabled = v !== false; },
    isEnabled: () => isOn(),
    _scores: Object.keys(SCORES)
  };
  document.addEventListener('pointerdown', unlock, {once:true, capture:true, passive:true});
  document.addEventListener('keydown', unlock, {once:true, capture:true});
})();