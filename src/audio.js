// Real-recording Web Audio engine (studio-normalized Wikimedia Commons cat recordings)
// Master volume control + zero artificial oscillator meows.

class CatAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.enabled = true;
    this.volume = 0.85; // 0.0 .. 1.0 master multiplier
    this.buffers = {};
    this.loading = false;
    this.loaded = false;
    this.purrSource = null;
    this.purrGain = null;
    this.purrActive = false;
    this.eatSource = null;
    this.eatGain = null;
    this.eatActive = false;
    this.chatterTimer = null;
    this.lastMeowIdx = -1;
    this.noiseBuffer = null;

    this.soundFiles = {
      meow_1: '../assets/sounds/meow_1.mp3',
      meow_2: '../assets/sounds/meow_2.mp3',
      meow_3: '../assets/sounds/meow_3.mp3',
      meow_4: '../assets/sounds/meow_4.mp3',
      meow_dom: '../assets/sounds/meow_dom.mp3',
      chirp: '../assets/sounds/chirp.mp3',
      purr: '../assets/sounds/purr.mp3',
      hiss: '../assets/sounds/hiss.mp3',
      growl: '../assets/sounds/growl.mp3',
      eat: '../assets/sounds/eat.mp3',
    };

    this.preloadPromise = this._preload();
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const len = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    return this.ctx;
  }

  async _preload() {
    if (this.loaded) return;
    if (this.preloadPromise) return this.preloadPromise;
    this.loading = true;
    const ctx = this._ensureContext();
    if (!ctx) {
      this.loading = false;
      return;
    }
    await Promise.all(
      Object.entries(this.soundFiles).map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          this.buffers[key] = await ctx.decodeAudioData(arr);
        } catch (err) {
          console.error('Audio load failed:', key, err);
        }
      })
    );
    this.loaded = true;
    this.loading = false;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.04);
    }
    if (!this.enabled) {
      if (this.chatterTimer) {
        clearTimeout(this.chatterTimer);
        this.chatterTimer = null;
      }
      this.stopPurr(0.15);
      this.stopEating(0.15);
    }
  }

  setVolume(vol01) {
    this.volume = Math.max(0, Math.min(1, Number(vol01)));
    if (this.masterGain && this.ctx && this.enabled) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  _playBuffer(key, { volume = 0.55, rate = 1.0, offset = 0, duration = undefined } = {}) {
    if (!this.enabled || this.volume <= 0.01) return null;
    const ctx = this._ensureContext();
    const buf = this.buffers[key];
    if (!ctx || !this.masterGain || !buf) {
      if (!this.loaded) this._preload();
      return null;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    src.connect(gain);
    gain.connect(this.masterGain);
    src.onended = () => {
      try { src.disconnect(); } catch (_) {}
      try { gain.disconnect(); } catch (_) {}
    };
    try {
      if (duration !== undefined) src.start(ctx.currentTime, offset, duration);
      else src.start(ctx.currentTime, offset);
    } catch (_) {
      try { gain.disconnect(); } catch (_) {}
      return null;
    }
    return { src, gain };
  }

  startPurr() {
    if (!this.enabled || this.volume <= 0.01 || this.purrActive) return;
    const ctx = this._ensureContext();
    const buf = this.buffers.purr;
    if (!ctx || !this.masterGain || !buf) { if (!this.loaded) this._preload(); return; }
    this.purrActive = true;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = 0.6;
    src.loopEnd = Math.max(2.0, buf.duration - 0.6);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.46, now + 0.45);
    src.connect(gain);
    gain.connect(this.masterGain);
    try { src.start(now, 0.6); } catch (_) { this.purrActive = false; return; }
    this.purrSource = src;
    this.purrGain = gain;
  }

  stopPurr(fadeSec = 0.55) {
    if (!this.purrActive || !this.ctx || !this.purrGain || !this.purrSource) {
      this.purrActive = false;
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.purrSource;
    const gain = this.purrGain;
    this.purrActive = false;
    this.purrSource = null;
    this.purrGain = null;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      src.onended = () => {
        try { src.disconnect(); } catch (_) {}
        try { gain.disconnect(); } catch (_) {}
      };
      src.stop(now + fadeSec + 0.05);
    } catch (_) {}
  }

  startEating() {
    if (!this.enabled || this.volume <= 0.01 || this.eatActive) return;
    const ctx = this._ensureContext();
    const buf = this.buffers.eat;
    if (!ctx || !this.masterGain || !buf) { if (!this.loaded) this._preload(); return; }
    this.eatActive = true;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.50, now + 0.25);
    src.connect(gain);
    gain.connect(this.masterGain);
    try { src.start(now, 0); } catch (_) { this.eatActive = false; return; }
    this.eatSource = src;
    this.eatGain = gain;
  }

  stopEating(fadeSec = 0.35) {
    if (!this.eatActive || !this.ctx || !this.eatGain || !this.eatSource) {
      this.eatActive = false;
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.eatSource;
    const gain = this.eatGain;
    this.eatActive = false;
    this.eatSource = null;
    this.eatGain = null;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      src.onended = () => {
        try { src.disconnect(); } catch (_) {}
        try { gain.disconnect(); } catch (_) {}
      };
      src.stop(now + fadeSec + 0.05);
    } catch (_) {}
  }

  playChirp(pitchMul = 1.0) {
    if (!this.enabled) return;
    const rate = (0.98 + Math.random() * 0.10) * Math.min(1.18, Math.max(0.88, pitchMul));
    this._playBuffer('chirp', { volume: 0.42, rate });
  }

  playBegMeow() {
    if (!this.enabled) return;
    const pool = ['meow_1', 'meow_2', 'meow_3', 'meow_4', 'meow_dom'].filter((k) => Boolean(this.buffers[k]));
    if (pool.length === 0) { this._preload(); return; }
    let idx = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && idx === this.lastMeowIdx) idx = (idx + 1) % pool.length;
    this.lastMeowIdx = idx;
    this._playBuffer(pool[idx], { volume: 0.62, rate: 0.96 + Math.random() * 0.08 });
  }

  playGrowl() {
    if (!this.enabled) return;
    this._playBuffer('growl', { volume: 0.42, rate: 0.94 + Math.random() * 0.12 });
  }

  playHiss() {
    if (!this.enabled) return;
    this._playBuffer('hiss', { volume: 0.48, rate: 0.96 + Math.random() * 0.10 });
  }

  playSwat() {
    if (!this.enabled || this.volume <= 0.01) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, now);
    bp.frequency.exponentialRampToValueAtTime(360, now + 0.10);
    bp.Q.setValueAtTime(1.0, now);
    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0001, now);
    nEnv.gain.exponentialRampToValueAtTime(0.11, now + 0.018);
    nEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    noise.connect(bp);
    bp.connect(nEnv);
    nEnv.connect(this.masterGain);
    noise.onended = () => { try { noise.disconnect(); bp.disconnect(); nEnv.disconnect(); } catch (_) {} };
    noise.start(now);
    noise.stop(now + 0.13);
  }

  playSoftTap() {
    if (!this.enabled || this.volume <= 0.01) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(620, now);
    lp.frequency.exponentialRampToValueAtTime(190, now + 0.075);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(0.045, now + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    n.connect(lp);
    lp.connect(env);
    env.connect(this.masterGain);
    n.onended = () => { try { n.disconnect(); lp.disconnect(); env.disconnect(); } catch (_) {} };
    n.start(now);
    n.stop(now + 0.095);
  }

  playChatter() {
    if (!this.enabled) return;
    if (this.chatterTimer) clearTimeout(this.chatterTimer);
    this._playBuffer('chirp', { volume: 0.28, rate: 1.18, offset: 0.02, duration: 0.28 });
    this.chatterTimer = setTimeout(() => {
      this.chatterTimer = null;
      if (this.enabled) this._playBuffer('chirp', { volume: 0.24, rate: 1.24, offset: 0.04, duration: 0.24 });
    }, 240);
  }

  playSniff() {
    if (!this.enabled || this.volume <= 0.01) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.15;
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1850 + i * 200, t);
      bp.Q.setValueAtTime(1.6, t);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.016, t + 0.02);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
      n.connect(bp);
      bp.connect(env);
      env.connect(this.masterGain);
      n.onended = () => { try { n.disconnect(); bp.disconnect(); env.disconnect(); } catch (_) {} };
      n.start(t);
      n.stop(t + 0.10);
    }
  }

  playLand(strength = 1.0) {
    if (!this.enabled || this.volume <= 0.01) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.08);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(Math.min(0.065, 0.035 * strength), now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.10);
    osc.connect(env);
    env.connect(this.masterGain);
    osc.onended = () => { try { osc.disconnect(); env.disconnect(); } catch (_) {} };
    osc.start(now);
    osc.stop(now + 0.11);
  }
}

window.CatAudio = CatAudio;
