// British Shorthair Desktop Cat — Engine v5 (Complete Desktop Companion)
// - Brain v4 strict posture graph + arousal thermodynamics + macro behavioral phases
// - Food bowl Prop + Hunger drive + real eating crunch audio (eat.mp3)
// - Bouncing Yarn Ball physics toy (throw/drag/cat chases & bats it!)
// - Red Laser Pointer toy (cat chases & pounces right at cursor!)
// - Smart contextual Persian dialogues (vibe coding, late night, AFK, hungry, fed, swat, toys)
// - Multi-monitor roaming + window-to-window hopping (Chrome <-> VS Code)

const WALK_SEQUENCE = [0, 1, 2, 3, 5, 6, 7];
const PET_SEQUENCE = [0, 1, 2, 1, 0, 3];

const POSTURE_TIER = {
  run: 'HIGH_MOTION',
  pounce: 'HIGH_MOTION',
  jump: 'HIGH_MOTION',
  walk: 'STANDING',
  idle: 'STANDING',
  sniff: 'STANDING',
  eat: 'STANDING',
  stretch: 'STANDING',
  sit: 'SEATED',
  groom: 'SEATED',
  yawn: 'SEATED',
  pet: 'SEATED',
  swat: 'SEATED',
  play_tap: 'SEATED',
  loaf: 'LOUNGING',
  belly: 'LOUNGING',
  sleep_curled: 'SLEEPING',
  sleep: 'SLEEPING',
  picked: 'AIRBORNE',
};

class CatEngine {
  constructor(manifest, audio, onStateChange, onStatusUpdate) {
    this.manifest = manifest;
    this.audio = audio;
    this.onStateChange = onStateChange || (() => {});
    this.onStatusUpdate = onStatusUpdate || (() => {});

    this.config = {
      scale: 1.0,
      volume: 85,
      sassiness: 50,
      vibeIntervalSec: 90,
      alwaysOnTop: true,
      soundEnabled: true,
      roamMode: 'taskbar',
      paused: false,
      autonomous: true,
      followCursor: true,
      perchOnWindows: true,
      vibeReminder: true,
      openAtLogin: false,
      bond: 55,
    };

    this.display = {
      width: window.innerWidth,
      height: window.innerHeight,
      taskbarTop: window.innerHeight - 48,
      workLeft: 0,
      workRight: window.innerWidth,
      workTop: 0,
      monitors: [{ id: 0, primary: true, left: 0, right: window.innerWidth, top: 0, taskbarTop: window.innerHeight - 48 }],
    };

    this.windowLedges = [];
    this.perchWindowId = null;

    this.x = Math.round(this.display.width * 0.55);
    this.y = this.display.taskbarTop;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.visualFacing = 1;

    this.speedFactor = 0;
    this.walkSpeedScale = 1.0;
    this.targetX = null;
    this.activeGoal = null;
    this.routineQueue = [];
    this.stateHistory = [];
    this.jumpData = null;

    const hour = new Date().getHours();
    const isNight = (hour >= 23 || hour < 7);
    this.needs = {
      energy: isNight ? 50 : 78,
      hunger: 82, // 100=full, 0=starving
      mood: 76,
      curiosity: isNight ? 38 : 66,
      groomNeed: 24,
      patience: 92,
      boredom: 16,
      bond: 55,
      arousal: 18,
    };
    this.restTime = 0;
    this.activeTime = 0;
    this.lastHighMotionAgo = 60;
    this.loafTime = 0;

    this.phase = isNight ? 'wind_down' : 'calm_perch';
    this.phaseTimer = 0;
    this.phaseDuration = this._rollPhaseDuration(this.phase);
    this.statusEmitTimer = 0.4;

    this.state = 'sit';
    this.stateTimer = 0;
    this.stateDuration = 14;
    this.animTime = 0;
    this.frameIndex = 0;
    this.subPrevFrame = 0;
    this.subBlend = 1.0;
    this.subBlendDuration = 0.0;

    // Interactive Toys & Food Props
    this.foodBowl = null;    // { x, y, fill: 1..0, winId, eatingAt, fadeOut }
    this.yarnBall = null;    // { x, y, vx, vy, rot, r, dragging, dragOffX, dragOffY, lastX, lastY }
    this.laserMode = false;
    this.laserTrail = [];    // [{ x, y, age }]
    this.toyChaseCooldown = 0;
    this.yarnBatCooldown = 0;
    this.laserPounceCooldown = 0;
    this.laserTurnCooldown = 0;
    this.laserTargetX = null;
    this.laserVelX = 0;
    this.lastLaserRawX = null;
    this.tapDir = -1;
    this.tapBatted = false;
    this.tapTarget = null;
    this.tapCount = 0;
    this.lastToysActive = false;

    // Contextual Dialogue Bubble
    this.speechBubble = null;
    this.lastBubbleText = '';
    this.aiApp = null;
    this.aiFg = false;
    this.vibeCooldown = 7.0;
    this.lastPetAtAgo = 30.0;
    this.lateNightCooldown = 90.0;
    this.hungryBubbleCooldown = 45.0;

    // Biological motion channels
    this.breathPhase = 0;
    this.tailPhase = 0;
    this.earTwitchTimer = 4.2 + Math.random() * 5.0;
    this.earTwitch = 0;
    this.strideBobY = 0;
    this.bodyPitch = 0;
    this.wiggleX = 0;
    this.dreamTwitchTimer = 6 + Math.random() * 7;
    this.dreamTwitch = 0;
    this.curShadowW = 130;

    // Blink / glance / grumpy
    this.blinkTimer = 3.0;
    this.blinkStep = 0;
    this.blinkStepTimer = 0;
    this.glanceTimer = 0;
    this.grumpyTimer = 0;

    // Drag & physics
    this.dragging = false;
    this.dragSwingAccum = 0;
    this.dragOffsetX = 0;
    this.dragOffsetY = 0;
    this.lastDragX = 0;
    this.tiltAngle = 0;
    this.tiltVel = 0;
    this.falling = false;
    this.fallStartY = 0;
    this.squash = 0;
    this.squashVel = 0;
    this.lungeX = 0;
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.petLeanAngle = 0;
    this.petLiftBias = 0;

    // Pointer / AFK / petting / swat
    this.lastCursorX = -1;
    this.lastCursorY = -1;
    this.cursorMovedRecently = 0;
    this.userIdleSeconds = 0;
    this.wasUserAfk = false;
    this.wasOverCat = false;
    this.hoverTime = 0;
    this.hoverAwayTime = 10;
    this.petting = false;
    this.petSessionTime = 0;
    this.petTolerance = 7.0;
    this.moodCooldown = 0;
    this.swatCooldown = 0;
    this.cursorVisitCooldown = 16;
    this.jumpCooldown = 22;
    this.yawnCooldown = 18;
    this.shakeAccum = 0;
    this.pokeCount = 0;
    this.pokeResetTimer = 0;

    // Audio event guards
    this.swatGrowled = false;
    this.swatHissed = false;
    this.swatHit = false;
    this.swatCursorTarget = null;
    this.pounceChattered = false;
    this.pounceLanded = false;
    this.sniffPlayed = false;

    this.particles = [];
    this.heartSpawnTimer = 0;
    this.manualHold = 0;
  }

  _rollPhaseDuration(phase) {
    switch (phase) {
      case 'calm_perch': return 45 + Math.random() * 55;
      case 'explore': return 35 + Math.random() * 40;
      case 'groom_session': return 26 + Math.random() * 24;
      case 'play_zoomies': return 18 + Math.random() * 18;
      case 'cooldown': return 18 + Math.random() * 16;
      case 'wind_down': return 38 + Math.random() * 32;
      case 'rest_nap': return 65 + Math.random() * 110;
      case 'waking_up': return 18 + Math.random() * 12;
      default: return 45;
    }
  }

  _enterPhase(nextPhase, clearQueue = false) {
    this.phase = nextPhase;
    this.phaseTimer = 0;
    this.phaseDuration = this._rollPhaseDuration(nextPhase);
    if (clearQueue) this.routineQueue = [];
    this._emitStatus();
  }

  _getPhaseLabel() {
    switch (this.phase) {
      case 'calm_perch': return 'آرام و تماشاگر';
      case 'explore': return 'گشت‌وگذار کنجکاو';
      case 'groom_session': return 'رسیدگی به خود';
      case 'play_zoomies': return 'بازیگوش و پرانرژی';
      case 'cooldown': return 'در حال آرام شدن';
      case 'wind_down': return 'آماده خوابیدن';
      case 'rest_nap': return 'خواب عمیق';
      case 'waking_up': return 'بیدار شدن تدریجی';
      default: return 'آرام';
    }
  }

  _say(category, { duration = 6.2, meow = false, customText = null } = {}) {
    const D = window.CatDialogues;
    let text = customText;
    if (!text && D) {
      if (category === 'vibe') {
        const key = (this.aiApp || '').toLowerCase();
        if (D.vibeByApp[key] && Math.random() < 0.45) text = D.vibeByApp[key];
        else text = D.pick(D.vibeCoding, this.lastBubbleText);
      } else if (D[category]) {
        text = D.pick(D[category], this.lastBubbleText);
      }
    }
    if (!text) return;
    this.lastBubbleText = text;
    this.speechBubble = { text, age: 0, duration };
    if (meow) this.audio && this.audio.playBegMeow();
  }

  _monitorForX(x) {
    const ms = this.display.monitors || [];
    for (const m of ms) {
      if (x >= m.left && x <= m.right) return m;
    }
    return ms[0] || { left: this.display.workLeft, right: this.display.workRight, top: this.display.workTop, taskbarTop: this.display.taskbarTop };
  }

  applyDisplayInfo(info) {
    this.display.width = info.bounds.width;
    this.display.height = info.bounds.height;
    this.display.taskbarTop = info.taskbarTop;
    this.display.workLeft = info.workLeft;
    this.display.workRight = info.workRight;
    this.display.workTop = info.workTop;
    if (Array.isArray(info.monitors) && info.monitors.length > 0) {
      this.display.monitors = info.monitors;
    }
    if (info.config) {
      if (typeof info.config.bond === 'number') this.needs.bond = Math.max(10, Math.min(100, info.config.bond));
      this.applyConfig(info.config);
    }
    this.x = this._clampX(this.x);
    const mon = this._monitorForX(this.x);
    if (!this.perchWindowId && (this.config.roamMode === 'taskbar' || this.y > mon.taskbarTop)) {
      this.y = mon.taskbarTop;
    }
  }

  applyConfig(cfg) {
    const prevMode = this.config.roamMode;
    this.config = { ...this.config, ...cfg };
    if (this.audio) {
      this.audio.setEnabled(this.config.soundEnabled);
      this.audio.setVolume((this.config.volume ?? 85) / 100);
    }
    if (!this.config.perchOnWindows && this.perchWindowId) {
      this.perchWindowId = null;
      this.falling = true;
      this.fallStartY = this.y;
    }
    if (prevMode !== this.config.roamMode && this.config.roamMode === 'taskbar' && !this.dragging) {
      this.perchWindowId = null;
      this.falling = true;
      this.fallStartY = this.y;
    }
    if (this.config.paused) {
      this.vx = 0;
      this.speedFactor = 0;
      this.audio && this.audio.stopPurr(0.25);
      this.audio && this.audio.stopEating(0.2);
    }
  }

  setWindowLedges(ledges) {
    this.windowLedges = Array.isArray(ledges) ? ledges : [];
    if (this.foodBowl && this.foodBowl.winId) {
      const bw = this.windowLedges.find((w) => w.id === this.foodBowl.winId);
      if (bw) {
        this.foodBowl.y = bw.t;
        this.foodBowl.x = Math.max(bw.l + 40, Math.min(bw.r - 40, this.foodBowl.x));
      } else {
        this.foodBowl.winId = null;
        this.foodBowl.y = this._monitorForX(this.foodBowl.x).taskbarTop;
      }
    }
    if (this.perchWindowId && !this.dragging && this.state !== 'jump') {
      const win = this.windowLedges.find((w) => w.id === this.perchWindowId);
      if (!win) {
        this.perchWindowId = null;
        this.falling = true;
        this.fallStartY = this.y;
        this.vy = 20;
      } else {
        const sc = this.config.scale;
        const margin = 80 * sc;
        this.y = win.t;
        this.x = Math.max(win.l + margin, Math.min(win.r - margin, this.x));
      }
    }
  }

  setAiAppStatus(status) {
    this.aiApp = status && status.app ? status.app : null;
    this.aiFg = Boolean(status && status.fg);
  }

  triggerVibePlea(manual = false) {
    if (this.dragging || this.config.paused) return;
    if (!['sit', 'loaf', 'pet', 'swat', 'jump', 'eat'].includes(this.state)) {
      this.setState('sit', { bypassGuard: true, duration: 12.0 });
    } else if (this.state === 'sit') {
      this.glanceTimer = 0;
      this.blinkStep = 0;
      this._setFrame(0, 0.0);
    }
    this._say('vibe', {
      duration: 6.8,
      meow: true,
      customText: manual ? 'وایب کدینگ کافیه یکمم به من توجه کن' : null,
    });
    const base = Math.max(30, this.config.vibeIntervalSec || 90);
    this.vibeCooldown = manual ? base : (base * (0.85 + Math.random() * 0.45));
  }

  // --- FEEDING & CERAMIC FOOD BOWL ---
  dropFoodBowl() {
    if (this.dragging || this.config.paused) return;
    const sc = this.config.scale;
    const sb = this._getSurfaceBounds();
    const offset = (this.x + 170 * sc < sb.right) ? 165 * sc : -165 * sc;
    const bx = Math.max(sb.left + 20, Math.min(sb.right - 20, this.x + offset));
    this.foodBowl = { x: bx, y: sb.top, fill: 1.0, winId: this.perchWindowId, fade: 1.0, done: false };
    this.audio && this.audio.playChirp(1.12);
    this._say('hungry', { duration: 3.2, customText: 'آخ جون غذا! دارم میام!' });
    this.routineQueue = [];
    this.setState('walk', { targetX: bx - (bx > this.x ? 78 * sc : -78 * sc), goal: 'eat_bowl', speedScale: 1.08, bypassGuard: true });
  }

  _syncToysActive() {
    const active = Boolean(this.laserMode || this.yarnBall);
    if (active === this.lastToysActive) return;
    this.lastToysActive = active;
    if (typeof window !== 'undefined' && window.desktopCat && window.desktopCat.setToysActive) {
      window.desktopCat.setToysActive(active);
    }
  }

  // --- TOYS: RED LASER & BOUNCING YARN BALL ---
  toggleLaser() {
    this.laserMode = !this.laserMode;
    this.laserTrail = [];
    this.laserTargetX = this.lastCursorX >= 0 ? this.lastCursorX : this.x;
    this.lastLaserRawX = this.laserTargetX;
    this.laserVelX = 0;
    this.laserTurnCooldown = 0;
    this.laserPounceCooldown = 0.25;
    if (this.laserMode) {
      this.needs.boredom = 0;
      this.needs.arousal = Math.max(this.needs.arousal, 45);
      this._enterPhase('play_zoomies', true);
      this.audio && this.audio.playChirp(1.15);
      this._say('laser', { duration: 4.0 });
    } else {
      this._enterPhase('cooldown', true);
      this.setState('idle', { bypassGuard: true, duration: 4.0 });
    }
    this._syncToysActive();
  }

  toggleYarnBall() {
    if (this.yarnBall) {
      this.yarnBall = null;
      if (this.state === 'run' || this.state === 'pounce') {
        this._enterPhase('cooldown', true);
        this.setState('idle', { bypassGuard: true });
      }
      this._syncToysActive();
      return;
    }
    const sc = this.config.scale;
    const sb = this._getSurfaceBounds();
    const dropX = Math.max(sb.left + 40, Math.min(sb.right - 40, this.x + (Math.random() < 0.5 ? -210 : 210) * sc));
    this.yarnBall = {
      x: dropX,
      y: Math.max(40, sb.top - 180 * sc),
      floorY: sb.top,
      vx: (dropX > this.x ? -1 : 1) * 165 * sc,
      vy: -80,
      rot: 0,
      r: 22 * sc,
      dragging: false,
      dragOffX: 0,
      dragOffY: 0,
      lastX: dropX,
      lastY: 0,
    };
    this.needs.boredom = 0;
    this._enterPhase('play_zoomies', true);
    this.audio && this.audio.playChirp(1.1);
    this._say('ball', { duration: 4.0 });
    this._syncToysActive();
  }

  stopAllToys() {
    if (this.laserMode) this.laserMode = false;
    this.laserTrail = [];
    this.yarnBall = null;
    this._syncToysActive();
  }

  _getSurfaceBounds() {
    const sc = this.config.scale;
    const margin = this.perchWindowId ? 82 * sc : 102 * sc;
    if (this.perchWindowId) {
      const win = this.windowLedges.find((w) => w.id === this.perchWindowId);
      if (win && win.r - win.l > margin * 2.2) {
        return { left: win.l + margin, right: win.r - margin, top: win.t };
      }
    }
    // Multi-monitor spanning: allow walking seamlessly across adjacent monitors!
    const ms = this.display.monitors || [];
    const minLeft = ms.length ? Math.min(...ms.map((m) => m.left)) : this.display.workLeft;
    const maxRight = ms.length ? Math.max(...ms.map((m) => m.right)) : this.display.workRight;
    const mon = this._monitorForX(this.x);
    return {
      left: minLeft + margin,
      right: Math.max(minLeft + margin, maxRight - margin),
      top: mon.taskbarTop,
    };
  }

  centerOnScreen() {
    this.perchWindowId = null;
    this.jumpData = null;
    this.audio && this.audio.stopEating(0.15);
    const prim = (this.display.monitors || []).find((m) => m.primary) || this.display.monitors[0];
    this.x = Math.round((prim.left + prim.right) * 0.5);
    this.y = prim.taskbarTop;
    this.vx = 0;
    this.vy = 0;
    this.speedFactor = 0;
    this.targetX = null;
    this.falling = false;
    this._enterPhase('calm_perch', true);
    this.setState('sit', { manual: true, bypassGuard: true });
  }

  triggerZoomies() {
    this.needs.energy = Math.max(this.needs.energy, 86);
    this.needs.arousal = Math.max(this.needs.arousal, 55);
    this.needs.boredom = 0;
    this._enterPhase('play_zoomies', true);
    const playAct = Math.random() < 0.48 ? 'pounce' : 'run';
    this.routineQueue = [
      { state: playAct },
      { state: 'walk', opts: { speedScale: 0.72, duration: playAct === 'run' ? 5.8 : 4.2 } },
      { state: 'idle', opts: { duration: 4.5 } },
      { state: 'sit', opts: { duration: 14.0 } },
    ];
    this.setState('stretch', { manual: true, bypassGuard: true });
  }

  jumpToWindow(force = false) {
    if (!this.config.perchOnWindows && !force) return false;
    if (this.windowLedges.length === 0 || this.dragging || this.state === 'jump') return false;
    const sc = this.config.scale;
    // Supports window-to-window hopping (Chrome -> VS Code) as well as taskbar -> window!
    const candidates = this.windowLedges.filter((w) => w.id !== this.perchWindowId && w.r - w.l >= 280);
    if (candidates.length === 0) {
      if (this.perchWindowId) {
        const mon = this._monitorForX(this.x);
        this._startJump(Math.max(mon.left + 130 * sc, Math.min(mon.right - 130 * sc, this.x + (Math.random() < 0.5 ? -90 : 90))), mon.taskbarTop, null);
        return true;
      }
      return false;
    }
    candidates.sort((a, b) => Math.abs((a.l + a.r) * 0.5 - this.x) + Math.abs(a.t - this.y) - (Math.abs((b.l + b.r) * 0.5 - this.x) + Math.abs(b.t - this.y)));
    const win = candidates[0];
    const margin = 95 * sc;
    const destX = Math.max(win.l + margin, Math.min(win.r - margin, this.x));
    this._startJump(destX, win.t, win.id);
    return true;
  }

  _startJump(destX, destY, targetWinId) {
    this.perchWindowId = null;
    this.facing = destX >= this.x ? 1 : -1;
    const dist = Math.hypot(destX - this.x, destY - this.y);
    const flightDur = Math.max(0.44, Math.min(0.86, 0.36 + dist / 980));
    const peakY = Math.min(this.y, destY) - Math.max(58, Math.min(140, Math.abs(destY - this.y) * 0.25 + 62)) * this.config.scale;
    this.jumpData = { phase: 'crouch', t: 0, flightDur, sx: this.x, sy: this.y, ex: destX, ey: destY, peakY, targetWinId };
    this.jumpCooldown = 28 + Math.random() * 24;
    this.needs.arousal = Math.min(100, this.needs.arousal + 22);
    this.lastHighMotionAgo = 0;
    this.setState('jump', { bypassGuard: true });
  }

  _clampX(x) {
    const b = this._getSurfaceBounds();
    return Math.max(b.left, Math.min(b.right, x));
  }

  _hasAnim(key) {
    return Boolean(this.manifest && this.manifest.animations && this.manifest.animations[key]);
  }

  getVisualKey(state = this.state) {
    if (state === 'eat') return this._hasAnim('sniff') ? 'sniff' : 'idle';
    if (state === 'sleep' || state === 'sleep_curled') return this._hasAnim('sleep_curled') ? 'sleep_curled' : 'loaf';
    if (state === 'stretch') return this._hasAnim('stretch') ? 'stretch' : 'idle';
    if (state === 'pet') return this._hasAnim('pet') ? 'pet' : 'sit';
    if (state === 'swat' || state === 'play_tap') return this._hasAnim('swat') ? 'swat' : 'sit';
    if (state === 'sniff') return this._hasAnim('sniff') ? 'sniff' : 'idle';
    if (state === 'pounce') return this._hasAnim('pounce') ? 'pounce' : 'run';
    if (state === 'belly') return this._hasAnim('belly') ? 'belly' : 'loaf';
    if (state === 'jump') return this._hasAnim('pounce') ? 'pounce' : 'run';
    if (state === 'picked') return 'picked';
    return state;
  }

  getAnimMeta(state = this.state) {
    return this.manifest.animations[this.getVisualKey(state)] || this.manifest.animations.sit;
  }

  _setFrame(nextFrame) {
    if (nextFrame === this.frameIndex) return;
    this.subPrevFrame = this.frameIndex;
    this.frameIndex = nextFrame;
    this.subBlend = 1.0; // Always solid crisp opacity!
  }

  getCurrentDrawInfo() {
    const meta = this.getAnimMeta(this.state);
    const key = this.getVisualKey(this.state);
    const isProfile = ['walk', 'run', 'idle', 'stretch', 'sniff', 'eat', 'pounce'].includes(key) || this.state === 'eat' || this.state === 'play_tap';
    return {
      key,
      meta,
      frame: Math.min(meta.frameCount - 1, Math.max(0, this.frameIndex)),
      prevFrame: this.frameIndex,
      subBlend: 1.0,
      facing: isProfile ? this.visualFacing : 1,
    };
  }

  _getMoodLabel() {
    if (this.state === 'eat') return 'در حال غذا خوردن';
    if (this.state === 'swat') return 'عصبی!';
    if (this.state === 'pet') return 'عاشق ناز';
    if (this.laserMode || this.yarnBall) return 'سرگرم بازی!';
    if (this.state === 'pounce') return 'شکار بازیگوش!';
    if (this.state === 'belly') return 'لم‌داده شکم‌باز';
    if (this.state === 'sleep' || this.state === 'sleep_curled') return 'خواب آرام';
    if (this.needs.hunger < 30) return 'گرسنه';
    if (this.needs.mood >= 78) return 'سرحال و مهربان';
    if (this.needs.mood >= 55) return 'آرام';
    if (this.needs.mood >= 35) return 'کمی کلافه';
    return 'بدخلق';
  }

  _emitStatus() {
    this.onStatusUpdate({
      state: this.state,
      phase: this.phase,
      phaseLabel: this._getPhaseLabel(),
      energy: Math.round(this.needs.energy),
      hunger: Math.round(this.needs.hunger),
      mood: Math.round(this.needs.mood),
      bond: Math.round(this.needs.bond),
      arousal: Math.round(this.needs.arousal),
      moodLabel: this._getMoodLabel(),
    });
  }

  _spawnHeart(big = false) {
    const sc = this.config.scale;
    this.particles.push({
      type: 'heart',
      x: this.x - 12 * sc + (Math.random() - 0.5) * 74 * sc,
      y: this.y - (184 + Math.random() * 24) * sc,
      vx: (Math.random() - 0.5) * 20,
      vy: -(38 + Math.random() * 22) * sc,
      size: ((big ? 11 : 8) + Math.random() * 4.5) * sc,
      age: 0,
      life: 1.05 + Math.random() * 0.45,
      wobblePhase: Math.random() * Math.PI * 2,
    });
  }

  _spawnDust(strength = 1.0) {
    const sc = this.config.scale;
    const count = Math.min(5, Math.max(2, Math.round(2.5 * strength)));
    for (let i = 0; i < count; i++) {
      const side = (i % 2 === 0 ? -1 : 1);
      this.particles.push({
        type: 'dust',
        x: this.x + side * (16 + Math.random() * 22) * sc,
        y: this.y - (2 + Math.random() * 5) * sc,
        vx: side * (24 + Math.random() * 34) * sc * strength,
        vy: -(8 + Math.random() * 14) * sc,
        size: (6 + Math.random() * 6) * sc,
        age: 0,
        life: 0.36 + Math.random() * 0.16,
      });
    }
  }

  _spawnSwatBurst() {
    const sc = this.config.scale;
    const hitX = this.swatCursorTarget ? (this.x - 116 * sc) * 0.72 + this.swatCursorTarget.x * 0.28 : this.x - 118 * sc;
    const hitY = this.swatCursorTarget ? (this.y - 136 * sc) * 0.72 + this.swatCursorTarget.y * 0.28 : this.y - 136 * sc;
    this.particles.push({ type: 'swat_ring', x: hitX, y: hitY, radius: 14 * sc, maxRadius: 58 * sc, age: 0, life: 0.28 });
    this.particles.push({ type: 'swat_slash', x: hitX, y: hitY, scale: sc, age: 0, life: 0.24, angle: -0.42 + (Math.random() - 0.5) * 0.16 });
  }

  _spawnAngerPulse() {
    const sc = this.config.scale;
    this.particles.push({ type: 'anger_mark', x: this.x + 28 * sc, y: this.y - 196 * sc, scale: sc, age: 0, life: 0.95 });
  }

  _enforcePostureSafety(from, to) {
    const ft = POSTURE_TIER[from] || 'SEATED';
    const tt = POSTURE_TIER[to] || 'SEATED';
    if (ft === 'HIGH_MOTION' && (tt === 'LOUNGING' || tt === 'SLEEPING')) {
      this.routineQueue.unshift({ state: 'idle', opts: { duration: 4.5 } }, { state: 'sit', opts: { duration: 12.0 } });
      return { state: 'walk', opts: { speedScale: 0.70, duration: 5.5 } };
    }
    if (tt === 'SLEEPING' && ft !== 'LOUNGING') {
      if (ft === 'STANDING') {
        this.routineQueue.unshift({ state: 'yawn' }, { state: 'loaf', opts: { duration: 24.0 } }, { state: 'sleep_curled' });
        return { state: 'sit', opts: { duration: 10.0 } };
      }
      this.routineQueue.unshift({ state: 'loaf', opts: { duration: 22.0 } }, { state: 'sleep_curled' });
      return { state: 'yawn' };
    }
    if (ft === 'SLEEPING' && (tt === 'HIGH_MOTION' || to === 'walk')) {
      this.routineQueue.unshift({ state: 'yawn' }, { state: 'stretch' }, { state: 'idle', opts: { duration: 4.0 } });
      return { state: 'loaf', opts: { duration: 9.0 } };
    }
    if (ft === 'STANDING' && tt === 'LOUNGING') {
      this.routineQueue.unshift({ state: to });
      return { state: 'sit', opts: { duration: 9.0 } };
    }
    return null;
  }

  setState(next, opts = {}) {
    const valid = ['idle', 'walk', 'run', 'stretch', 'sit', 'groom', 'yawn', 'loaf', 'sleep', 'sleep_curled', 'sniff', 'eat', 'pounce', 'belly', 'jump', 'pet', 'swat', 'play_tap', 'picked'];
    if (!valid.includes(next)) next = 'sit';

    if (!opts.manual && !opts.bypassGuard && next !== this.state && !['picked', 'pet', 'swat', 'play_tap', 'jump', 'eat'].includes(next)) {
      const bridge = this._enforcePostureSafety(this.state, next);
      if (bridge) { next = bridge.state; opts = { ...bridge.opts, bypassGuard: true }; }
    }

    const prevState = this.state;
    if (prevState === 'pet' && next !== 'pet') { this.petting = false; this.audio && this.audio.stopPurr(0.42); }
    if (prevState === 'eat' && next !== 'eat') { this.audio && this.audio.stopEating(0.25); }

    if (next !== prevState && !['picked', 'pet', 'swat', 'play_tap', 'jump', 'eat'].includes(next)) {
      this.stateHistory.push(next);
      if (this.stateHistory.length > 7) this.stateHistory.shift();
    }

    this.state = next;
    this.stateTimer = 0;
    this.animTime = 0;
    this.frameIndex = 0;
    this.subPrevFrame = 0;
    this.subBlend = 1.0;
    this.strideBobY = 0;
    this.bodyPitch = 0;
    this.wiggleX = 0;
    this.lungeX = 0;
    this.targetX = opts.targetX ?? null;
    this.activeGoal = opts.goal ?? null;
    this.manualHold = opts.manual ? 12.0 : 0.0;

    if (next === 'loaf') this.loafTime = 0;
    if (next === 'run') { this.needs.arousal = Math.min(100, this.needs.arousal + 45); this.lastHighMotionAgo = 0; }
    else if (next === 'pounce') { this.needs.arousal = Math.min(100, this.needs.arousal + 40); this.lastHighMotionAgo = 0; }
    else if (next === 'swat') { this.needs.arousal = Math.min(100, this.needs.arousal + 46); this.lastHighMotionAgo = 0; }
    else if (next === 'picked') { this.needs.arousal = Math.min(100, this.needs.arousal + 24); }

    const sb = this._getSurfaceBounds();
    if (next === 'walk') {
      this.walkSpeedScale = opts.speedScale ?? (this.phase === 'cooldown' || this.phase === 'wind_down' ? 0.68 : 0.96);
      if (this.targetX !== null) {
        this.targetX = Math.max(sb.left, Math.min(sb.right, this.targetX));
        this.facing = this.targetX >= this.x ? 1 : -1;
      } else if (opts.dir) this.facing = opts.dir;
      else if (this.x <= sb.left + 60) this.facing = 1;
      else if (this.x >= sb.right - 60) this.facing = -1;
      else if (Math.random() < 0.45) this.facing = -this.facing;
      this.speedFactor = prevState === 'run' ? 1.18 : Math.min(this.speedFactor, 0.25);
      this.stateDuration = opts.duration ?? (this.targetX !== null ? 16.0 : (5.0 + Math.random() * 6.5));
      this.needs.boredom = Math.max(0, this.needs.boredom - 12);
    } else if (next === 'run') {
      if (opts.dir) this.facing = opts.dir;
      else if (this.x <= sb.left + 160) this.facing = 1;
      else if (this.x >= sb.right - 160) this.facing = -1;
      else if (Math.random() < 0.5) this.facing = -this.facing;
      this.speedFactor = 0.35;
      this.stateDuration = opts.duration ?? (2.1 + Math.random() * 1.4);
      this.needs.boredom = Math.max(0, this.needs.boredom - 34);
    } else if (next === 'stretch') {
      if (opts.dir) this.facing = opts.dir;
      this.stateDuration = 4.25;
    } else if (next === 'sniff') {
      this.sniffPlayed = false;
      this.needs.curiosity = Math.max(0, this.needs.curiosity - 16);
      this.needs.boredom = Math.max(0, this.needs.boredom - 10);
      this.stateDuration = 3.4 + Math.random() * 1.0;
    } else if (next === 'eat') {
      if (this.foodBowl) this.facing = this.foodBowl.x >= this.x ? 1 : -1;
      this.stateDuration = 5.6;
      this.frameIndex = 1;
      this.audio && this.audio.startEating();
    } else if (next === 'pounce') {
      if (opts.dir) this.facing = opts.dir;
      else if (this.laserMode && this.lastCursorX >= 0) this.facing = this.lastCursorX >= this.x ? 1 : -1;
      else if (this.yarnBall) this.facing = this.yarnBall.x >= this.x ? 1 : -1;
      else if (this.lastCursorX >= 0 && Math.abs(this.lastCursorX - this.x) > 40) this.facing = this.lastCursorX >= this.x ? 1 : -1;
      this.pounceChattered = false;
      this.pounceLanded = false;
      this.needs.boredom = Math.max(0, this.needs.boredom - 35);
      this.needs.energy = Math.max(0, this.needs.energy - 7);
      this.stateDuration = 2.65;
    } else if (next === 'belly') {
      this.needs.mood = Math.min(100, this.needs.mood + 8);
      this.needs.boredom = Math.max(0, this.needs.boredom - 14);
      this.stateDuration = opts.duration ?? (16.0 + Math.random() * 16.0);
    } else if (next === 'idle') {
      this.speedFactor = 0;
      this.stateDuration = opts.duration ?? (4.2 + Math.random() * 4.0);
    } else if (next === 'sit') {
      this.speedFactor = 0;
      this.stateDuration = opts.duration ?? (12.0 + Math.random() * 16.0);
      this.blinkTimer = 2.0 + Math.random() * 3.2;
      this.blinkStep = 0;
      if (opts.grumpy) { this.grumpyTimer = 3.0; this.frameIndex = 4; }
    } else if (next === 'groom') {
      this.needs.groomNeed = 0;
      this.needs.mood = Math.min(100, this.needs.mood + 6);
      this.stateDuration = opts.duration ?? (6.5 + Math.random() * 6.0);
    } else if (next === 'yawn') {
      this.yawnCooldown = 38 + Math.random() * 20;
      const m = this.getAnimMeta('yawn');
      this.stateDuration = m.frameCount / m.fps + 0.65;
    } else if (next === 'loaf') {
      this.stateDuration = opts.duration ?? (22.0 + Math.random() * 20.0);
      this.blinkTimer = 3.6 + Math.random() * 4.0;
      this.blinkStep = 0;
    } else if (next === 'sleep' || next === 'sleep_curled') {
      this.stateDuration = opts.duration ?? (50.0 + Math.random() * 90.0);
    } else if (next === 'pet') {
      this.petting = true;
      this.petSessionTime = 0;
      const moodBonus = (this.needs.mood / 100) * 3.8;
      const bondBonus = (this.needs.bond / 100) * 3.4;
      this.petTolerance = opts.manual ? 18.0 : (4.5 + moodBonus + bondBonus + Math.random() * 2.6);
      this.needs.bond = Math.min(100, this.needs.bond + (this.speechBubble ? 2.5 : 1.4));
      if (this.speechBubble) this.speechBubble.age = Math.max(this.speechBubble.age, this.speechBubble.duration - 0.45);
      this.lastPetAtAgo = 0;
      this.heartSpawnTimer = 0.22;
      this.stateDuration = opts.manual ? 9.5 : 16.0;
      this.audio && this.audio.startPurr();
      if (Math.random() < 0.72 || opts.manual) this.audio && this.audio.playChirp(1.06);
      this._spawnHeart(true);
    } else if (next === 'swat') {
      this.needs.mood = Math.max(8, this.needs.mood - 12);
      this.needs.patience = Math.max(5, this.needs.patience - 26);
      this.needs.bond = Math.max(10, this.needs.bond - 0.8);
      this.needs.energy = Math.max(0, this.needs.energy - 4);
      this.stateDuration = 1.78;
      this.swatGrowled = false;
      this.swatHissed = false;
      this.swatHit = false;
      this.swatCooldown = 4.0;
      this.moodCooldown = 4.4;
      this.pokeCount = 0;
      this.shakeAccum = 0;
      this.grumpyTimer = 0;
      this._spawnAngerPulse();
      if (Math.random() < 0.65 && !this.speechBubble) {
        this._say(opts.reason === 'belly' ? 'bellyTrap' : 'swat', { duration: 2.6 });
      }
    } else if (next === 'play_tap') {
      // Gentle playful closed-mouth paw-tap using swat frame 2 (mirrored toward target!)
      this.tapDir = opts.tapDir ?? (this.yarnBall && this.yarnBall.x >= this.x ? 1 : -1);
      this.facing = -this.tapDir; // swat f2 paw extends left (-x), so flip when tapping right!
      this.visualFacing = this.facing;
      this.tapBatted = false;
      this.tapTarget = opts.target || 'yarn';
      this.speedFactor = 0;
      this.vx = 0;
      this.frameIndex = this.getAnimMeta('swat').frameCount >= 3 ? 2 : 0;
      this.stateDuration = 0.46;
      this.needs.boredom = Math.max(0, this.needs.boredom - 12);
    } else if (next === 'jump') {
      this.stateDuration = 99;
      this.frameIndex = 1;
    } else if (next === 'picked') {
      this.perchWindowId = null;
      this.jumpData = null;
      this.stateDuration = 9999;
      this.petting = false;
      this.routineQueue = [];
    }

    if (opts.manual && !['swat', 'stretch', 'yawn', 'pounce', 'sniff', 'jump', 'eat'].includes(next)) {
      if (next === 'sleep' || next === 'sleep_curled') { this._enterPhase('rest_nap', true); this.stateDuration = 120; }
      else if (next === 'loaf' || next === 'belly') { this._enterPhase('calm_perch', true); this.stateDuration = 35; }
      else if (next === 'sit') { this._enterPhase('calm_perch', true); this.stateDuration = 30; }
      else if (next === 'walk') { this._enterPhase('explore', true); this.stateDuration = 10; }
      else if (next === 'run') { this._enterPhase('play_zoomies', true); this.stateDuration = 3.2; }
      else if (next === 'groom') { this._enterPhase('groom_session', true); this.stateDuration = 9.0; }
      else if (next === 'pet') { this.stateDuration = 7.0; }
    }

    this.onStateChange(next);
    this._emitStatus();
  }

  _pickNextPhase() {
    const { energy: e, groomNeed: g, boredom: b, mood: m } = this.needs;
    const hour = new Date().getHours();
    const isNight = (hour >= 23 || hour < 7);
    if (e < (isNight ? 48 : 34) || (this.userIdleSeconds > 95 && e < 68)) return 'wind_down';
    if (this.phase === 'rest_nap') return 'waking_up';
    if (this.phase === 'waking_up') return g > 40 ? 'groom_session' : 'calm_perch';
    if (this.phase === 'cooldown') return g > 38 ? 'groom_session' : 'calm_perch';
    if (this.phase === 'wind_down') return (this.needs.arousal < 22 && this.state === 'loaf') ? 'rest_nap' : 'wind_down';
    if (this.phase === 'play_zoomies') return 'cooldown';

    const candidates = [
      ['calm_perch', 32 + (100 - b) * 0.2 + (isNight ? 18 : 0)],
      ['explore', 24 + b * 0.45 + (e > 50 ? 15 : 0)],
      ['groom_session', 10 + g * 0.72],
    ];
    if (e >= 72 && !isNight && this.lastHighMotionAgo > 55 && this.userIdleSeconds < 60 && m >= 55) candidates.push(['play_zoomies', 18 + b * 0.35]);
    if (e < (isNight ? 62 : 46) && this.needs.arousal < 28 && this.lastHighMotionAgo > 45) candidates.push(['wind_down', 28 + (100 - e) * 0.55]);
    const weighted = candidates.map(([p, w]) => [p, p === this.phase ? w * 0.28 : w]);
    const total = weighted.reduce((a, [, w]) => a + w, 0);
    let r = Math.random() * total;
    for (const [p, w] of weighted) { r -= w; if (r <= 0) return p; }
    return 'calm_perch';
  }

  _chooseNextState() {
    if (this.activeGoal === 'eat_bowl' && this.foodBowl && this.foodBowl.fill > 0.05) {
      this.setState('eat', { bypassGuard: true });
      return;
    }
    if (this.routineQueue.length > 0) {
      const next = this.routineQueue.shift();
      if (typeof next === 'string') this.setState(next);
      else this.setState(next.state, next.opts || {});
      return;
    }
    if (this.state === 'eat') {
      this.foodBowl = null;
      this.needs.hunger = Math.min(100, this.needs.hunger + 55);
      this.needs.energy = Math.min(100, this.needs.energy + 12);
      this.needs.mood = Math.min(100, this.needs.mood + 16);
      this.needs.bond = Math.min(100, this.needs.bond + 5);
      this._say('fed', { duration: 4.5 });
      this._enterPhase('groom_session', true);
      this.setState('groom', { bypassGuard: true, duration: 7.5 });
      return;
    }
    if (this.state === 'run' || this.state === 'pounce') {
      this._enterPhase('cooldown', true);
      const calmWalkDur = this.state === 'run' ? (4.8 + Math.random() * 2.5) : 0;
      if (calmWalkDur > 0) {
        this.routineQueue.push({ state: 'idle', opts: { duration: 4.5 + Math.random() * 2.5 } }, { state: 'sit', opts: { duration: 12.0 + Math.random() * 8.0 } });
        this.setState('walk', { speedScale: 0.68, duration: calmWalkDur });
      } else {
        this.routineQueue.push({ state: 'sit', opts: { duration: 12.0 + Math.random() * 8.0 } });
        this.setState('idle', { duration: 5.0 + Math.random() * 3.0 });
      }
      return;
    }
    if (this.state === 'swat') {
      this._enterPhase('cooldown', true);
      const sb = this._getSurfaceBounds();
      const awayDir = this.x < (sb.left + sb.right) * 0.5 ? 1 : -1;
      this.routineQueue.push({ state: 'sit', opts: { grumpy: true, duration: 11.0 } });
      this.setState('walk', { dir: awayDir, speedScale: 0.85, duration: 4.2 });
      return;
    }
    if (this.state === 'sleep' || this.state === 'sleep_curled') {
      this._enterPhase('waking_up', true);
      this.routineQueue.push({ state: 'yawn' }, { state: 'stretch' }, { state: 'idle', opts: { duration: 4.8 } }, { state: this.needs.groomNeed > 38 ? 'groom' : 'sit' });
      this.setState('loaf', { duration: 10.0 + Math.random() * 5.0 });
      return;
    }
    if (this.activeGoal === 'corner_nap') {
      this._enterPhase('wind_down', true);
      this.routineQueue.push({ state: 'yawn' }, { state: 'loaf', opts: { duration: 24.0 + Math.random() * 14.0 } });
      this.setState('sit', { duration: 11.0 + Math.random() * 5.0 });
      return;
    }
    if (this.activeGoal === 'cursor_visit') {
      this.setState('sit', { duration: 12.0 + Math.random() * 8.0 });
      this.glanceTimer = 2.0;
      return;
    }
    if (this.phaseTimer >= this.phaseDuration || (this.phase !== 'rest_nap' && this.phase !== 'wind_down' && this.needs.energy < 26)) {
      const nextPhase = this._pickNextPhase();
      if (nextPhase !== this.phase) {
        this._enterPhase(nextPhase, true);
        if (nextPhase === 'wind_down') {
          const sb = this._getSurfaceBounds();
          const corner = Math.random() < 0.5 ? sb.left + 65 : sb.right - 65;
          if (Math.abs(corner - this.x) > 160 * this.config.scale && POSTURE_TIER[this.state] !== 'LOUNGING') {
            this.setState('walk', { targetX: corner, goal: 'corner_nap', speedScale: 0.68 });
          } else if (POSTURE_TIER[this.state] !== 'LOUNGING') {
            this.routineQueue.push({ state: 'yawn' }, { state: 'loaf', opts: { duration: 25.0 + Math.random() * 14.0 } });
            this.setState('sit', { duration: 10.0 });
          } else {
            this.setState('loaf', { duration: 22.0 + Math.random() * 12.0 });
          }
          return;
        }
        if (nextPhase === 'play_zoomies') { this.triggerZoomies(); return; }
      }
    }

    const { energy: e, arousal, groomNeed: g, bond, mood } = this.needs;
    if (this.phase === 'wind_down') {
      if (this.state === 'loaf' && this.loafTime >= 20 && arousal < 18) { this._enterPhase('rest_nap', true); this.setState('sleep_curled', { duration: 55 + Math.random() * 95 }); return; }
      if (this.state === 'sit') { this.routineQueue.push({ state: 'loaf', opts: { duration: 26 + Math.random() * 14 } }); this.setState('yawn'); return; }
      if (this.state === 'yawn' || this.state === 'groom') { this.setState('loaf', { duration: 26 + Math.random() * 14 }); return; }
      this.setState('sit', { duration: 12.0 }); return;
    }
    if (this.phase === 'rest_nap') {
      if (this.state === 'loaf') this.setState('sleep_curled', { duration: 55 + Math.random() * 95 });
      else { this._enterPhase('waking_up', true); this.setState('loaf', { duration: 10.0 }); }
      return;
    }
    if (this.phase === 'cooldown') {
      if (g > 45 && this.state === 'sit') this.setState('groom', { duration: 8.0 });
      else this.setState('sit', { duration: 14.0 });
      return;
    }
    if (this.phase === 'groom_session') {
      if (this.state === 'groom') this.setState(Math.random() < 0.45 ? 'sit' : 'yawn', { duration: 8.0 });
      else if (this.state === 'yawn') { this._enterPhase('calm_perch', true); this.setState('sit', { duration: 14.0 }); }
      else this.setState('groom', { duration: 8.0 + Math.random() * 5.0 });
      return;
    }
    if (this.phase === 'explore') {
      if (this.config.perchOnWindows && this.jumpCooldown <= 0 && this.windowLedges.length > 0 && e > 50 && ['walk', 'idle'].includes(this.state) && Math.random() < 0.30) {
        if (this.jumpToWindow()) return;
      }
      if (this.state === 'walk') this.setState(Math.random() < 0.52 ? 'sniff' : 'idle', { duration: 4.5 + Math.random() * 3.0 });
      else if (this.state === 'sniff') this.setState('walk', { speedScale: 0.90, duration: 5.5 + Math.random() * 5.0 });
      else if (this.state === 'sit') this.setState('idle', { duration: 3.5 });
      else this.setState('walk', { speedScale: 0.94, duration: 5.5 + Math.random() * 5.5 });
      return;
    }
    if (this.config.followCursor && this.cursorVisitCooldown <= 0 && this.cursorMovedRecently > 0 && e > 42 && this.state === 'sit') {
      const sb = this._getSurfaceBounds();
      const dx = this.lastCursorX - this.x;
      if (Math.abs(dx) > 200 * this.config.scale && this.lastCursorX > sb.left && this.lastCursorX < sb.right && Math.abs(this.lastCursorY - this.y) < 340) {
        this.cursorVisitCooldown = 24 + Math.random() * 18;
        this.setState('walk', { targetX: this.lastCursorX + (dx > 0 ? -85 * this.config.scale : 85 * this.config.scale), goal: 'cursor_visit', speedScale: 0.90 });
        return;
      }
    }
    if (this.state === 'belly' || this.state === 'loaf') {
      if (arousal < 16 && e < 52) { this._enterPhase('rest_nap', true); this.setState('sleep_curled', { duration: 50 + Math.random() * 80 }); }
      else this.setState('sit', { duration: 14.0 + Math.random() * 10.0 });
      return;
    }
    if (this.state === 'sit') {
      const r = Math.random();
      if (arousal < 30 && this.restTime > 18 && r < 0.34) this.setState(mood > 68 && bond > 54 && Math.random() < 0.42 ? 'belly' : 'loaf');
      else if (g > 35 && r < 0.62) this.setState('groom');
      else if (e < 56 && this.yawnCooldown <= 0 && r < 0.78) this.setState('yawn');
      else this.setState('sit', { duration: 13.0 + Math.random() * 12.0 });
      return;
    }
    this.setState('sit', { duration: 13.0 + Math.random() * 11.0 });
  }

  onPokeClick(cx, cy) {
    if (this.dragging || this.state === 'swat' || this.state === 'jump' || this.state === 'eat' || this.config.paused) return;
    this.pokeCount += 1;
    this.pokeResetTimer = 2.2;
    this.needs.patience = Math.max(0, this.needs.patience - 18);
    this.needs.mood = Math.max(10, this.needs.mood - 6);
    this.swatCursorTarget = { x: cx, y: cy };
    const sassMul = 0.3 + ((this.config.sassiness ?? 50) / 100) * 1.4;
    if (this.pokeCount >= 2 || (Math.random() < 0.28 * sassMul && this.swatCooldown <= 0)) {
      this.setState('swat', { bypassGuard: true });
    } else if (this.state === 'sit') {
      this.grumpyTimer = 1.25;
      this._setFrame(4);
      this.audio && this.audio.playGrowl();
    }
  }

  onPointerHoverMotion(cx, cy, isOverCat, dt) {
    if (this.lastCursorX < 0) { this.lastCursorX = cx; this.lastCursorY = cy; return; }
    const moveDist = Math.hypot(cx - this.lastCursorX, cy - this.lastCursorY);
    if (this.laserMode && moveDist > 1) {
      this.laserTrail.push({ x: cx, y: cy, age: 0 });
      if (this.laserTrail.length > 14) this.laserTrail.shift();
    }
    if (moveDist > 4) {
      if (this.wasUserAfk && this.userIdleSeconds > 95) {
        this.wasUserAfk = false;
        this._say('afkReturn', { duration: 4.5, meow: this.needs.bond > 55 });
        if (['sleep', 'sleep_curled', 'loaf'].includes(this.state)) {
          this._enterPhase('waking_up', true);
          this.routineQueue = [{ state: 'yawn' }, { state: 'stretch' }, { state: 'sit' }];
          this.setState('loaf', { duration: 6.0, bypassGuard: true });
        } else if (this.state === 'sit') {
          this.glanceTimer = 2.0;
        }
      }
      this.cursorMovedRecently = 2.6;
      this.userIdleSeconds = 0;
    } else {
      this.cursorMovedRecently = Math.max(0, this.cursorMovedRecently - dt);
      this.userIdleSeconds += dt;
      if (this.userIdleSeconds > 95) this.wasUserAfk = true;
    }

    this.lastCursorX = cx;
    this.lastCursorY = cy;

    if (this.moodCooldown > 0) this.moodCooldown = Math.max(0, this.moodCooldown - dt);
    if (this.swatCooldown > 0) this.swatCooldown = Math.max(0, this.swatCooldown - dt);
    if (this.cursorVisitCooldown > 0) this.cursorVisitCooldown = Math.max(0, this.cursorVisitCooldown - dt);
    if (this.jumpCooldown > 0) this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    if (this.pokeResetTimer > 0) { this.pokeResetTimer -= dt; if (this.pokeResetTimer <= 0) this.pokeCount = 0; }

    if (this.laserMode || this.dragging || this.config.paused || this.falling || this.state === 'jump' || this.state === 'eat') {
      this.wasOverCat = false;
      return;
    }

    if (isOverCat) {
      this.hoverTime += dt;
      this.hoverAwayTime = 0;
      this.swatCursorTarget = { x: cx, y: cy };
      const sc = this.config.scale;
      const relY = (this.y - cy) / (208 * sc);
      const inBellyTrap = (this.state === 'belly' && this.frameIndex === 2) || (relY < 0.42 && moveDist > 4);
      const isGentleStroke = (moveDist >= 2 && moveDist <= 28);
      const isRoughShake = (moveDist > 38);
      if (isRoughShake) this.shakeAccum += dt * 3.0;
      else this.shakeAccum = Math.max(0, this.shakeAccum - dt * 0.9);
      if (this.state === 'swat') return;
      if (this.shakeAccum > 0.38 && this.swatCooldown <= 0) { this.setState('swat', { bypassGuard: true }); return; }

      if (this.state === 'pet') {
        this.petSessionTime += dt;
        const relX = Math.max(-1, Math.min(1, (cx - this.x) / (86 * sc)));
        this.petLeanAngle += (relX * 0.048 - this.petLeanAngle) * Math.min(1, dt * 7);
        this.petLiftBias += ((relY > 0.68 ? 0.012 : 0) - this.petLiftBias) * Math.min(1, dt * 5);
        if (isGentleStroke && !inBellyTrap) {
          this.needs.mood = Math.min(100, this.needs.mood + dt * 3.8);
          this.needs.bond = Math.min(100, this.needs.bond + dt * 0.65);
          this.needs.patience = Math.max(0, this.needs.patience - dt * 2.8);
        } else if (inBellyTrap) {
          this.needs.patience = Math.max(0, this.needs.patience - dt * 16.0);
        } else {
          this.needs.patience = Math.max(0, this.needs.patience - dt * 1.6);
        }
        if ((this.petSessionTime > this.petTolerance || this.needs.patience <= 6) && !this.manualHold && this.swatCooldown <= 0) {
          this.setState('swat', { bypassGuard: true });
        }
        return;
      }

      if (this.state === 'belly' && this.hoverTime >= 0.25 && this.moodCooldown <= 0) {
        if (this.needs.bond >= 72 && Math.random() < 0.65) {
          this._setFrame(3);
          this.audio && this.audio.startPurr();
          this._spawnHeart();
          this.needs.mood = Math.min(100, this.needs.mood + 6);
        } else if (this.swatCooldown <= 0) {
          this.setState('swat', { bypassGuard: true, reason: 'belly' });
        }
        this.moodCooldown = 1.8;
        return;
      }

      if (this.hoverTime >= 0.24 && this.moodCooldown <= 0 && this.state !== 'picked') {
        if (this.swatCooldown > 0.8 && this.state === 'sit') { this.grumpyTimer = Math.max(this.grumpyTimer, 0.9); return; }
        const sassMul = 0.25 + ((this.config.sassiness ?? 50) / 100) * 1.5;
        const isAsleep = (this.state === 'sleep' || this.state === 'sleep_curled');
        const bondDiscount = (this.needs.bond / 100) * 0.14;
        let angryChance = (0.14 + (1 - this.needs.mood / 100) * 0.36 - bondDiscount) * sassMul;
        if (isAsleep) angryChance += 0.18;
        if (inBellyTrap) angryChance += 0.20;
        angryChance = Math.max(0.03, Math.min(0.75, angryChance));
        if (Math.random() < angryChance && this.swatCooldown <= 0) this.setState('swat', { bypassGuard: true, reason: inBellyTrap ? 'belly' : 'normal' });
        else this.setState('pet', { bypassGuard: true });
        this.moodCooldown = 1.6;
      }
      this.wasOverCat = true;
    } else {
      this.hoverTime = 0;
      this.hoverAwayTime += dt;
      this.shakeAccum = Math.max(0, this.shakeAccum - dt * 1.4);
      this.petLeanAngle *= Math.exp(-6 * dt);
      this.petLiftBias *= Math.exp(-6 * dt);
      this.wasOverCat = false;
      this.needs.patience = Math.min(100, this.needs.patience + dt * 5.2);
      if (this.config.followCursor && this.state === 'sit' && this.grumpyTimer <= 0 && this.blinkStep === 0) {
        const dist = Math.hypot(cx - this.x, cy - (this.y - 120 * this.config.scale));
        if (dist < 420 && dist > 105 && cx > this.x + 35 && this.cursorMovedRecently > 1.8) {
          this.glanceTimer = Math.max(this.glanceTimer, 0.9);
        }
      }
      if (this.state === 'pet' && this.hoverAwayTime > 0.72 && this.manualHold <= 0) this.setState('sit', { bypassGuard: true, duration: 12.0 });
      if (this.state === 'belly' && this.hoverAwayTime > 0.6) this.audio && this.audio.stopPurr(0.45);
    }
  }

  startDrag(cursorX, cursorY) {
    this.dragging = true;
    this.falling = false;
    this.perchWindowId = null;
    this.jumpData = null;
    this.vy = 0;
    this.dragSwingAccum = 0;
    this.dragOffsetX = this.x - cursorX;
    this.dragOffsetY = this.y - cursorY;
    this.lastDragX = cursorX;
    this.setState('picked', { bypassGuard: true });
    this.audio && this.audio.stopPurr(0.2);
    this.audio && this.audio.stopEating(0.15);
  }

  updateDrag(cursorX, cursorY, dt) {
    if (!this.dragging) return;
    const dx = cursorX - this.lastDragX;
    this.lastDragX = cursorX;
    const estVx = dt > 0.001 ? dx / dt : 0;
    this.dragSwingAccum += Math.abs(dx) * 0.008;
    const targetAngle = Math.max(-0.34, Math.min(0.34, -estVx * 0.00042));
    this.tiltVel += (targetAngle - this.tiltAngle) * 48 * dt;
    this.tiltVel *= Math.exp(-7.5 * dt);
    this.tiltAngle += this.tiltVel * dt;
    this.x = Math.max(30, Math.min(this.display.width - 30, cursorX + this.dragOffsetX));
    this.y = Math.max(120 * this.config.scale, Math.min(this._monitorForX(this.x).taskbarTop, cursorY + this.dragOffsetY));
  }

  endDrag() {
    if (!this.dragging) return;
    this.dragging = false;
    this.vx = 0;
    if (this.config.perchOnWindows && this.config.roamMode === 'taskbar') {
      for (const w of this.windowLedges) {
        if (this.x >= w.l + 45 && this.x <= w.r - 45 && this.y >= w.t - 55 && this.y <= w.t + 35) {
          this.perchWindowId = w.id;
          this.y = w.t;
          this.squashVel = 2.4;
          this.audio && this.audio.playLand(0.8);
          this._spawnDust(0.8);
          this._enterPhase('calm_perch', true);
          this.setState('sit', { bypassGuard: true });
          return;
        }
      }
    }
    const mon = this._monitorForX(this.x);
    if (this.config.roamMode === 'taskbar' && this.y < mon.taskbarTop - 4) {
      this.falling = true;
      this.fallStartY = this.y;
      this.vy = 60;
    } else {
      this._enterPhase('calm_perch', true);
      this.setState('sit', { bypassGuard: true });
      this.tiltAngle = 0;
      this.tiltVel = 0;
      this.squashVel = 2.6;
    }
  }

  onDoubleClick() {
    if (this.dragging) return;
    const sassMul = 0.25 + ((this.config.sassiness ?? 50) / 100) * 1.4;
    if (Math.random() < 0.20 * sassMul && this.swatCooldown <= 0) { this.setState('swat', { bypassGuard: true }); return; }
    this.audio && this.audio.playChirp();
    if (this.state === 'sleep' || this.state === 'sleep_curled' || this.state === 'loaf') {
      this._enterPhase('waking_up', true);
      this.routineQueue = [{ state: 'yawn' }, { state: 'stretch' }, { state: 'sit' }];
      this.setState('loaf', { duration: 6.0, bypassGuard: true });
    } else if (this.state === 'sit') {
      this._enterPhase('play_zoomies', true);
      this.setState('pounce', { bypassGuard: true });
    } else {
      this.triggerZoomies();
    }
  }

  _updateYarnBall(dt) {
    const b = this.yarnBall;
    if (!b || b.dragging) return;
    const mon = this._monitorForX(b.x);
    let floorY = mon.taskbarTop;
    if (this.config.perchOnWindows) {
      for (const w of this.windowLedges) {
        if (b.x >= w.l && b.x <= w.r && b.y + b.r <= w.t + 12 && b.y + b.r + b.vy * dt >= w.t) {
          floorY = w.t;
          break;
        }
      }
    }
    b.floorY = floorY;
    b.vy += 1250 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.rot += (b.vx / Math.max(10, b.r)) * dt;

    if (b.y + b.r >= floorY) {
      b.y = floorY - b.r;
      if (Math.abs(b.vy) > 90) {
        b.vy = -b.vy * 0.62;
        this.audio && this.audio.playLand(Math.min(0.8, Math.abs(b.vy) / 500));
      } else {
        b.vy = 0;
        b.vx *= Math.exp(-1.9 * dt);
      }
    }
    const ms = this.display.monitors || [];
    const minX = (ms.length ? Math.min(...ms.map((m) => m.left)) : 0) + b.r;
    const maxX = (ms.length ? Math.max(...ms.map((m) => m.right)) : this.display.width) - b.r;
    if (b.x < minX) { b.x = minX; b.vx = Math.abs(b.vx) * 0.72; }
    if (b.x > maxX) { b.x = maxX; b.vx = -Math.abs(b.vx) * 0.72; }

    // Instant, lively yarn ball pursuit + delicate paw-tap!
    const distX = b.x - this.x;
    const absDx = Math.abs(distX);
    const sc = this.config.scale;
    const canReact = !this.dragging && !['picked', 'jump', 'eat', 'swat', 'play_tap'].includes(this.state);
    if (canReact && Math.abs(b.y - this.y) < 240 * sc && !this.laserMode) {
      const reach = 108 * sc;
      if (absDx <= reach && Math.abs(b.y - this.y) < 115 * sc && this.yarnBatCooldown <= 0) {
        // Immediate gentle paw-tap animation facing right at the yarn ball!
        this.yarnBatCooldown = 0.42;
        this.setState('play_tap', { tapDir: distX >= 0 ? 1 : -1, target: 'yarn', bypassGuard: true });
      } else if (absDx > reach) {
        const dir = distX >= 0 ? 1 : -1;
        const wantRun = absDx > 210 * sc;
        if (!['walk', 'run'].includes(this.state)) {
          this.setState(wantRun ? 'run' : 'walk', { dir, duration: 2.0, speedScale: 1.25, bypassGuard: true });
        } else {
          // Steer smoothly in real time so she never overshoots or ignores the ball!
          this.facing = dir;
          if (wantRun && this.state === 'walk') {
            this.setState('run', { dir, duration: 2.0, bypassGuard: true });
          } else if (!wantRun && absDx < 150 * sc && this.state === 'run') {
            this.setState('walk', { dir, duration: 1.4, speedScale: 1.15, bypassGuard: true });
          }
          if (this.stateDuration - this.stateTimer < 0.45) this.stateDuration = this.stateTimer + 1.2;
        }
      }
    }
  }

  _updateLaserChase(dt) {
    for (let i = this.laserTrail.length - 1; i >= 0; i--) {
      this.laserTrail[i].age += dt;
      if (this.laserTrail[i].age > 0.28) this.laserTrail.splice(i, 1);
    }
    if (!this.laserMode || this.lastCursorX < 0 || this.dragging || ['jump', 'eat', 'picked', 'swat', 'play_tap'].includes(this.state)) return;
    const sc = this.config.scale;
    // Smooth cursor tracking (low-pass filter) so fast flicks don't cause frantic spin-jitter!
    if (this.laserTargetX === null) this.laserTargetX = this.lastCursorX;
    if (this.lastLaserRawX === null) this.lastLaserRawX = this.lastCursorX;
    const rawVelX = (this.lastCursorX - this.lastLaserRawX) / Math.max(0.012, dt);
    this.lastLaserRawX = this.lastCursorX;
    this.laserVelX += (rawVelX - this.laserVelX) * Math.min(1, dt * 8.0);
    const alpha = Math.min(1, dt * 7.2);
    this.laserTargetX += (this.lastCursorX - this.laserTargetX) * alpha;

    const dx = this.laserTargetX - this.x;
    const absDx = Math.abs(dx);
    const desiredDir = dx >= 0 ? 1 : -1;
    const cursorSpeed = Math.abs(this.laserVelX);

    // Hysteresis before flipping direction: prevents instant ping-ponging when laser whips overhead!
    const needTurn = desiredDir !== this.facing;
    if (needTurn && absDx > 92 * sc && this.laserTurnCooldown <= 0) {
      this.facing = desiredDir;
      this.laserTurnCooldown = 0.28;
    }

    if (this.state === 'pounce') return;

    // Clean non-overlapping zones: far = run, mid = brisk stalk/walk, close = pounce or alert watch!
    if (absDx > 175 * sc) {
      if (this.state !== 'run') {
        this.setState('run', { dir: this.facing, duration: 2.0, bypassGuard: true });
      } else if (this.stateDuration - this.stateTimer < 0.45) {
        this.stateDuration = this.stateTimer + 1.4;
      }
      this.targetX = this.laserTargetX;
    } else if (absDx > 78 * sc) {
      if (this.state !== 'walk' && this.state !== 'run') {
        this.setState('walk', { dir: this.facing, duration: 1.6, speedScale: 1.24, bypassGuard: true });
      } else if (this.state === 'run' && absDx < 125 * sc && this.laserTurnCooldown <= 0) {
        this.setState('walk', { dir: this.facing, duration: 1.4, speedScale: 1.15, bypassGuard: true });
      } else if (this.stateDuration - this.stateTimer < 0.4) {
        this.stateDuration = this.stateTimer + 1.2;
      }
      this.targetX = this.laserTargetX;
    } else {
      // Close to dot: only pounce/tap when dot isn't whipping wildly across screen!
      if (cursorSpeed < 560 * sc && this.laserPounceCooldown <= 0) {
        this.laserPounceCooldown = 1.45;
        if (Math.random() < 0.38) {
          this.setState('play_tap', { tapDir: desiredDir, target: 'laser', bypassGuard: true });
        } else {
          this.setState('pounce', { dir: desiredDir, bypassGuard: true });
        }
      } else if (!['idle', 'sit'].includes(this.state)) {
        this.setState('idle', { duration: 1.2, bypassGuard: true });
      }
    }
  }

  _updateNeeds(dt) {
    const n = this.needs;
    this.phaseTimer += dt;
    this.lastHighMotionAgo += dt;
    this.lastPetAtAgo += dt;
    if (this.yawnCooldown > 0) this.yawnCooldown = Math.max(0, this.yawnCooldown - dt);
    if (this.lateNightCooldown > 0) this.lateNightCooldown = Math.max(0, this.lateNightCooldown - dt);
    if (this.hungryBubbleCooldown > 0) this.hungryBubbleCooldown = Math.max(0, this.hungryBubbleCooldown - dt);

    // Hunger ticks down gently over ~18 minutes
    n.hunger = Math.max(0, n.hunger - dt * 0.09);

    const tier = POSTURE_TIER[this.state] || 'SEATED';
    if (['SEATED', 'LOUNGING', 'SLEEPING'].includes(tier)) { this.restTime += dt; this.activeTime = Math.max(0, this.activeTime - dt * 0.6); }
    else { this.activeTime += dt; this.restTime = 0; }
    if (this.state === 'loaf') this.loafTime += dt;

    if (this.state === 'sleep_curled' || this.state === 'sleep') {
      n.arousal = Math.max(0, n.arousal - dt * 3.8);
      n.energy = Math.min(100, n.energy + dt * 1.6);
      n.mood = Math.min(100, n.mood + dt * 0.45);
      n.curiosity = Math.min(100, n.curiosity + dt * 0.7);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.65);
      n.boredom = Math.max(0, n.boredom - dt * 0.8);
    } else if (this.state === 'loaf' || this.state === 'belly') {
      n.arousal = Math.max(0, n.arousal - dt * 2.4);
      n.energy = Math.min(100, n.energy + dt * 0.8);
      n.mood = Math.min(100, n.mood + dt * 0.35);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.5);
    } else if (this.state === 'run' || this.state === 'pounce') {
      n.energy = Math.max(0, n.energy - dt * 3.2);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 2.2);
      n.mood = Math.min(100, n.mood + dt * 0.9);
      n.boredom = Math.max(0, n.boredom - dt * 5.0);
    } else if (this.state === 'walk') {
      n.arousal = Math.max(0, n.arousal - dt * 1.8);
      n.energy = Math.max(0, n.energy - dt * 0.55);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.9);
      n.boredom = Math.max(0, n.boredom - dt * 1.0);
    } else if (this.state === 'groom') {
      n.arousal = Math.max(0, n.arousal - dt * 2.6);
      n.energy = Math.max(0, n.energy - dt * 0.15);
    } else if (this.state === 'stretch') {
      n.arousal = Math.max(0, n.arousal - dt * 0.6);
      n.energy = Math.min(100, n.energy + dt * 0.6);
      n.mood = Math.min(100, n.mood + dt * 0.8);
    } else {
      n.arousal = Math.max(0, n.arousal - dt * 1.5);
      n.energy = Math.max(0, n.energy - dt * 0.08);
      n.curiosity = Math.min(100, n.curiosity + dt * 0.7);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.45);
      n.boredom = Math.min(100, n.boredom + dt * 0.75);
    }
    n.mood += (72 - n.mood) * dt * 0.012;

    // Contextual bubbles (non-spammy!)
    if (this.speechBubble) {
      this.speechBubble.age += dt;
      if (this.speechBubble.age >= this.speechBubble.duration) this.speechBubble = null;
    } else if (!this.dragging && !this.falling && !['jump', 'swat', 'pet', 'eat'].includes(this.state)) {
      const hour = new Date().getHours();
      if (n.hunger < 25 && this.hungryBubbleCooldown <= 0) {
        this.hungryBubbleCooldown = 95;
        this._say('hungry', { duration: 6.0, meow: true });
      } else if ((hour >= 0 && hour < 5) && this.lateNightCooldown <= 0 && this.userIdleSeconds < 30) {
        this.lateNightCooldown = 600;
        this._say('lateNight', { duration: 6.5 });
      } else if (this.config.vibeReminder && this.aiApp) {
        this.vibeCooldown -= dt * (this.aiFg ? 1.15 : 0.72);
        if (this.vibeCooldown <= 0 && this.lastPetAtAgo > 18.0) {
          this.triggerVibePlea(false);
        }
      }
    }
  }

  _updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) { this.particles.splice(i, 1); continue; }
      if (p.type === 'heart') { p.x += (p.vx + Math.sin(p.age * 4.5 + p.wobblePhase) * 14) * dt; p.y += p.vy * dt; p.vy *= Math.exp(-0.55 * dt); }
      else if (p.type === 'dust') { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= Math.exp(-4.5 * dt); }
      else if (p.type === 'swat_ring') { const t = p.age / p.life; p.radius = p.maxRadius * (0.25 + 0.75 * (1 - Math.pow(1 - t, 3))); }
    }
  }

  _updateJump(dt) {
    const j = this.jumpData;
    if (!j) { this.setState('idle', { bypassGuard: true }); return; }
    j.t += dt;
    if (j.phase === 'crouch') {
      this.frameIndex = 1;
      this.squash = 0.22 * Math.min(1, j.t / 0.20);
      if (j.t >= 0.24) { j.phase = 'flight'; j.t = 0; this.squash = -0.10; this._spawnDust(1.0); this.frameIndex = 2; }
      return;
    }
    if (j.phase === 'flight') {
      const u = Math.min(1, j.t / j.flightDur);
      const cx = (j.sx + j.ex) * 0.5;
      const mu = 1 - u;
      this.x = mu * mu * j.sx + 2 * mu * u * cx + u * u * j.ex;
      this.y = mu * mu * j.sy + 2 * mu * u * j.peakY + u * u * j.ey;
      const slopeY = 2 * mu * (j.peakY - j.sy) + 2 * u * (j.ey - j.peakY);
      this.bodyPitch = Math.max(-0.28, Math.min(0.28, slopeY * 0.00055 * this.facing));
      this.frameIndex = u < 0.22 ? 2 : (u < 0.80 ? 3 : 4);
      if (u >= 1) {
        this.x = j.ex; this.y = j.ey; this.perchWindowId = j.targetWinId; this.bodyPitch = 0;
        this.squashVel = 3.2; this.audio && this.audio.playLand(1.1); this._spawnDust(1.3);
        j.phase = 'land'; j.t = 0; this.frameIndex = 5;
      }
      return;
    }
    if (j.phase === 'land' && j.t >= 0.22) {
      this.jumpData = null;
      this._enterPhase('calm_perch', true);
      this.setState('sit', { bypassGuard: true, duration: 14.0 });
    }
  }

  update(dt) {
    dt = Math.min(0.05, Math.max(0.001, dt));
    if (this.toyChaseCooldown > 0) this.toyChaseCooldown = Math.max(0, this.toyChaseCooldown - dt);
    if (this.yarnBatCooldown > 0) this.yarnBatCooldown = Math.max(0, this.yarnBatCooldown - dt);
    if (this.laserPounceCooldown > 0) this.laserPounceCooldown = Math.max(0, this.laserPounceCooldown - dt);
    if (this.laserTurnCooldown > 0) this.laserTurnCooldown = Math.max(0, this.laserTurnCooldown - dt);
    this._updateParticles(dt);
    this._updateYarnBall(dt);
    this._updateLaserChase(dt);

    const turnSpeed = 11.5;
    if (Math.abs(this.facing - this.visualFacing) > 0.01) {
      const dir = this.facing > this.visualFacing ? 1 : -1;
      this.visualFacing += dir * turnSpeed * dt;
      if ((dir > 0 && this.visualFacing > this.facing) || (dir < 0 && this.visualFacing < this.facing)) this.visualFacing = this.facing;
    }

    const targetShadowW = this.state === 'jump' ? 0 : (this.getAnimMeta(this.state).shadowWidth || 0);
    this.curShadowW += (targetShadowW - this.curShadowW) * Math.min(1, dt * 6.5);

    this.squashVel += -this.squash * 190 * dt;
    this.squashVel *= Math.exp(-15 * dt);
    this.squash += this.squashVel * dt;
    if (Math.abs(this.squash) < 0.001 && Math.abs(this.squashVel) < 0.005) { this.squash = 0; this.squashVel = 0; }
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);

    if (this.dragging) { this.breathPhase += dt * 1.4; return; }
    if (this.state === 'jump') { this._updateJump(dt); return; }

    if (this.falling) {
      const prevY = this.y;
      this.vy += 1750 * dt;
      this.y += this.vy * dt;
      this.tiltAngle *= Math.exp(-8 * dt);
      if (this.config.perchOnWindows) {
        for (const w of this.windowLedges) {
          if (this.x >= w.l + 55 && this.x <= w.r - 55 && prevY <= w.t && this.y >= w.t) {
            this.y = w.t; this.vy = 0; this.perchWindowId = w.id; this.falling = false; this.tiltAngle = 0;
            this.squashVel = 2.8; this.audio && this.audio.playLand(0.95); this._spawnDust(1.0);
            this._enterPhase('calm_perch', true); this.setState('sit', { bypassGuard: true }); return;
          }
        }
      }
      const mon = this._monitorForX(this.x);
      if (this.y >= mon.taskbarTop) {
        this.y = mon.taskbarTop; this.vy = 0; this.tiltAngle = 0; this.tiltVel = 0; this.falling = false;
        const dropHeight = Math.max(0, mon.taskbarTop - this.fallStartY);
        this.squashVel = Math.min(4.6, 2.2 + dropHeight / 140);
        this.audio && this.audio.playLand(Math.min(1.3, 0.7 + dropHeight / 400));
        this._spawnDust(Math.min(1.5, 0.8 + dropHeight / 300));
        if (dropHeight > 220 || this.dragSwingAccum > 2.2) {
          this.needs.mood = Math.max(10, this.needs.mood - 12);
          this.needs.bond = Math.max(10, this.needs.bond - 1.0);
          this._say('dropped', { duration: 3.4 });
          this._enterPhase('cooldown', true);
          this.setState(Math.random() < 0.42 ? 'swat' : 'sit', { grumpy: true, bypassGuard: true });
        } else {
          this._enterPhase('calm_perch', true);
          this.setState('sit', { bypassGuard: true });
        }
      }
      return;
    }

    this.tiltAngle *= Math.exp(-10 * dt);
    if (this.config.paused) return;

    this._updateNeeds(dt);
    this.statusEmitTimer -= dt;
    if (this.statusEmitTimer <= 0) { this.statusEmitTimer = 2.0; this._emitStatus(); }

    const breathSpeed = (this.state === 'sleep' || this.state === 'sleep_curled') ? 0.24
      : (this.state === 'loaf' || this.state === 'belly' ? 0.30 : (this.state === 'pet' ? 0.38 : 0.34));
    this.breathPhase += dt * breathSpeed * Math.PI * 2;
    this.tailPhase += dt * (this.state === 'idle' ? 1.85 : 1.0);

    if (['sit', 'idle', 'loaf', 'sleep_curled'].includes(this.state)) {
      this.earTwitchTimer -= dt;
      if (this.earTwitchTimer <= 0) { this.earTwitch = 0.20; this.earTwitchTimer = 4.5 + Math.random() * 6.5; }
    }
    if (this.earTwitch > 0) this.earTwitch = Math.max(0, this.earTwitch - dt);
    if (this.state === 'sleep_curled' || this.state === 'sleep') {
      this.dreamTwitchTimer -= dt;
      if (this.dreamTwitchTimer <= 0) { this.dreamTwitch = 0.22; this.dreamTwitchTimer = 6.5 + Math.random() * 9.0; }
    }
    if (this.dreamTwitch > 0) this.dreamTwitch = Math.max(0, this.dreamTwitch - dt);

    this.stateTimer += dt;
    this.animTime += dt;
    if (this.manualHold > 0) this.manualHold = Math.max(0, this.manualHold - dt);

    const sc = this.config.scale;
    const sb = this._getSurfaceBounds();
    this.strideBobY *= Math.exp(-12 * dt);
    this.bodyPitch *= Math.exp(-10 * dt);
    this.wiggleX *= Math.exp(-14 * dt);

    if (this.state === 'walk') {
      const m = this.getAnimMeta('walk');
      const walkFps = m.fps * Math.max(0.72, Math.min(1.15, this.speedFactor * this.walkSpeedScale));
      this._setFrame(WALK_SEQUENCE[Math.floor(this.animTime * walkFps) % WALK_SEQUENCE.length]);
      let desiredFactor = this.walkSpeedScale;
      if (this.stateTimer < 0.42) desiredFactor *= (this.stateTimer / 0.42);
      if (this.stateDuration - this.stateTimer < 0.55) desiredFactor = Math.min(desiredFactor, Math.max(0.18, ((this.stateDuration - this.stateTimer) / 0.55) * this.walkSpeedScale));
      if (this.targetX !== null && !this.laserMode) {
        const distLeft = Math.abs(this.targetX - this.x);
        if (distLeft < 95 * sc) desiredFactor = Math.min(desiredFactor, Math.max(0.22, (distLeft / (95 * sc)) * this.walkSpeedScale));
        if (distLeft <= 18 * sc) { this.x = this.targetX; this.targetX = null; this._chooseNextState(); return; }
      }
      this.speedFactor += (desiredFactor - this.speedFactor) * Math.min(1, dt * 4.5);
      const phase = (this.animTime * walkFps) * (Math.PI * 2 / WALK_SEQUENCE.length);
      this.strideBobY = Math.abs(Math.sin(phase)) * -1.8 * sc * Math.min(1, this.speedFactor);
      this.bodyPitch = Math.sin(phase * 2) * 0.005 * this.facing * Math.min(1, this.speedFactor);
      this.vx = this.facing * 94 * sc * this.speedFactor;
      this.x += this.vx * dt;
      if (!this.perchWindowId) this.y = this._monitorForX(this.x).taskbarTop;
      if (this.x <= sb.left) { this.x = sb.left; this.facing = 1; this.targetX = null; }
      else if (this.x >= sb.right) { this.x = sb.right; this.facing = -1; this.targetX = null; }
    } else if (this.state === 'run') {
      const m = this.getAnimMeta('run');
      const phaseF = (this.animTime * m.fps) % m.frameCount;
      this._setFrame(Math.floor(phaseF));
      const leapBoost = (phaseF >= 1.5 && phaseF <= 3.3) ? 1.24 : 0.90;
      const distToEdge = this.facing > 0 ? (sb.right - this.x) : (this.x - sb.left);
      let desiredRun = Math.min(1, this.stateTimer / 0.28);
      if (distToEdge < 180 * sc) desiredRun = Math.min(desiredRun, Math.max(0.32, distToEdge / (180 * sc)));
      this.speedFactor += (desiredRun - this.speedFactor) * Math.min(1, dt * 9);
      if (phaseF >= 1.7 && phaseF <= 3.2) { const u = (phaseF - 1.7) / 1.5; this.strideBobY = -Math.sin(u * Math.PI) * 10 * sc; this.bodyPitch = Math.cos(u * Math.PI) * -0.045 * this.facing; }
      else { this.strideBobY = 0; this.bodyPitch = 0.015 * this.facing; }
      this.vx = this.facing * 238 * sc * leapBoost * this.speedFactor;
      this.x += this.vx * dt;
      if (!this.perchWindowId) this.y = this._monitorForX(this.x).taskbarTop;
      if (this.x <= sb.left + 8) { this.x = sb.left + 8; this.stateTimer = this.stateDuration; }
      else if (this.x >= sb.right - 8) { this.x = sb.right - 8; this.stateTimer = this.stateDuration; }
    } else if (this.state === 'eat') {
      if (this.foodBowl) {
        this.foodBowl.fill = Math.max(0, 1.0 - this.stateTimer / this.stateDuration);
        this.facing = this.foodBowl.x >= this.x ? 1 : -1;
      }
      // Smooth steady lowered-head pose with gentle slow chewing bob (zero 19px f1<->f2 snap!)
      this._setFrame(1);
      this.strideBobY = Math.sin(this.animTime * 4.8) * 0.9 * sc;
      this.vx = 0;
    } else if (this.state === 'pounce') {
      const t = this.stateTimer;
      if (t < 0.45) this._setFrame(0);
      else if (t < 1.35) {
        this._setFrame(1);
        this.wiggleX = Math.sin(t * 28) * 3.2 * sc;
        if (!this.pounceChattered && t > 0.65) { this.pounceChattered = true; this.audio && this.audio.playChatter(); }
      } else if (t < 1.58) { this._setFrame(2); this.x = Math.max(sb.left, Math.min(sb.right, this.x + this.facing * 185 * sc * dt)); }
      else if (t < 1.90) { this._setFrame(3); const u = (t - 1.58) / 0.32; this.strideBobY = -Math.sin(u * Math.PI) * 34 * sc; this.x = Math.max(sb.left, Math.min(sb.right, this.x + this.facing * 260 * sc * dt)); }
      else if (t < 2.22) {
        this._setFrame(4);
        if (!this.pounceLanded) { this.pounceLanded = true; this.squashVel = 2.6; this.audio && this.audio.playLand(0.85); this._spawnDust(0.95); }
      } else this._setFrame(5);
      this.vx = 0;
    } else if (this.state === 'sniff') {
      const t = this.stateTimer;
      if (t < 0.55) this._setFrame(0);
      else if (t < 1.55) { this._setFrame(1); if (!this.sniffPlayed) { this.sniffPlayed = true; this.audio && this.audio.playSniff(); } }
      else if (t < 2.55) this._setFrame(2);
      else this._setFrame(3);
      this.vx = 0;
    } else if (this.state === 'belly') {
      const t = this.stateTimer;
      if (t < 0.8) this._setFrame(0);
      else if (t < 1.8) this._setFrame(1);
      else if (t < this.stateDuration - 3.6) this._setFrame(2);
      else this._setFrame(3);
      this.vx = 0;
    } else if (this.state === 'stretch') {
      const t = this.stateTimer;
      if (t < 0.48) this._setFrame(0);
      else if (t < 0.95) this._setFrame(1);
      else if (t < 1.85) this._setFrame(2);
      else if (t < 2.95) this._setFrame(3);
      else if (t < 3.65) this._setFrame(4);
      else this._setFrame(5);
      this.stateDuration = 4.25;
      this.vx = 0;
    } else if (this.state === 'groom') {
      const m = this.getAnimMeta('groom');
      this._setFrame(Math.floor(this.animTime * m.fps) % m.frameCount);
      this.vx = 0;
    } else if (this.state === 'yawn') {
      const m = this.getAnimMeta('yawn');
      this._setFrame(Math.min(m.frameCount - 1, Math.floor(this.animTime * m.fps)));
      this.vx = 0;
    } else if (this.state === 'pet') {
      const f = PET_SEQUENCE[Math.floor(this.animTime * 0.62) % PET_SEQUENCE.length];
      if (f !== this.frameIndex) { this._setFrame(f); this.squashVel = 0.48; }
      this.vx = 0;
      this.heartSpawnTimer -= dt;
      if (this.heartSpawnTimer <= 0) { this._spawnHeart(); this.heartSpawnTimer = 0.58 + Math.random() * 0.42; }
    } else if (this.state === 'play_tap') {
      const t = this.stateTimer;
      const d = this.tapDir;
      this._setFrame(this.getAnimMeta('swat').frameCount >= 3 ? 2 : 0);
      if (t < 0.14) {
        const u = t / 0.14;
        this.lungeX = -d * 5 * sc * Math.sin(u * Math.PI * 0.5);
        this.bodyPitch = -d * 0.03 * u;
      } else if (t < 0.28) {
        const u = (t - 0.14) / 0.14;
        const reach = Math.sin(u * Math.PI * 0.5);
        this.lungeX = d * (24 * reach - 5 * (1 - reach)) * sc;
        this.bodyPitch = d * 0.055 * reach;
        if (!this.tapBatted && t >= 0.18) {
          this.tapBatted = true;
          this.tapCount += 1;
          this.squashVel = 0.9;
          this.audio && this.audio.playSoftTap();
          if (this.tapTarget === 'yarn' && this.yarnBall) {
            const big = (this.tapCount % 3 === 0);
            const sb = this._getSurfaceBounds();
            // Avoid pinning ball endlessly into a screen edge: bounce playfully back toward center!
            let batDir = d;
            if (d > 0 && this.yarnBall.x > sb.right - 90 * sc) batDir = -1;
            else if (d < 0 && this.yarnBall.x < sb.left + 90 * sc) batDir = 1;
            this.yarnBall.vx = batDir * (big ? (330 + Math.random() * 110) : (235 + Math.random() * 110)) * sc;
            this.yarnBall.vy = -(big ? (210 + Math.random() * 90) : (130 + Math.random() * 75)) * sc;
            this._spawnDust(big ? 0.8 : 0.45);
          } else {
            this._spawnDust(0.4);
          }
        }
      } else {
        const u = Math.min(1, (t - 0.28) / 0.18);
        this.lungeX = d * 24 * sc * (1 - u);
        this.bodyPitch = d * 0.055 * (1 - u);
      }
      this.vx = 0;
    } else if (this.state === 'swat') {
      const t = this.stateTimer;
      if (t < 0.42) { this._setFrame(0); this.lungeX = Math.sin(t * 50) * 1.2 * sc; if (!this.swatGrowled) { this.swatGrowled = true; this.audio && this.audio.playGrowl(); } }
      else if (t < 0.82) { this._setFrame(1); this.lungeX = Math.sin(t * 62) * 1.6 * sc; if (!this.swatHissed) { this.swatHissed = true; this.audio && this.audio.playHiss(); } }
      else if (t < 1.05) { this._setFrame(2); this.lungeX = 9.5 * sc * ((t - 0.82) / 0.23); this.bodyPitch = 0.045; }
      else if (t < 1.32) {
        this._setFrame(3);
        const p = Math.min(1, (t - 1.05) / 0.085);
        this.lungeX = (9.5 - 31 * p) * sc; this.bodyPitch = -0.055 * (1 - p * 0.5);
        if (!this.swatHit) { this.swatHit = true; this.shakeTime = 0.16; this.shakeAmp = 4.2 * sc; this.audio && this.audio.playSwat(); this._spawnSwatBurst(); }
      } else { this._setFrame(0); this.lungeX *= Math.exp(-12 * dt); }
      this.vx = 0;
    } else if (this.state === 'sit') {
      this.vx = 0;
      if (this.grumpyTimer > 0) { this.grumpyTimer -= dt; this._setFrame(this.getAnimMeta('sit').frameCount >= 5 ? 4 : 0); }
      else this._updateBlink(dt, true);
    } else if (this.state === 'loaf') {
      this.vx = 0;
      const sleepiness = Math.max(0, Math.min(1, (this.loafTime / 24) * 0.7 + (1 - this.needs.arousal / 40) * 0.3));
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        if (this.frameIndex === 0) { this._setFrame(1); this.blinkTimer = 0.8 + sleepiness * 4.5 + Math.random() * 1.2; }
        else { this._setFrame(0); this.blinkTimer = Math.max(1.2, 4.4 - sleepiness * 2.8) + Math.random() * 2.0; }
      }
    } else { this.vx = 0; this.frameIndex = 0; }

    if (['swat', 'play_tap', 'yawn', 'stretch', 'sniff', 'pounce', 'eat'].includes(this.state) && this.stateTimer >= this.stateDuration) {
      if (this.state === 'play_tap' && (this.yarnBall || this.laserMode)) {
        this.facing = this.tapDir;
        this.visualFacing = this.tapDir;
        this.setState('idle', { duration: 0.35, bypassGuard: true });
      } else {
        this._chooseNextState();
      }
    } else if (this.config.autonomous && this.manualHold <= 0 && !['pet', 'eat', 'play_tap'].includes(this.state) && this.stateTimer >= this.stateDuration && !this.laserMode) {
      this._chooseNextState();
    } else if (this.state === 'pet' && this.manualHold > 0 && this.stateTimer >= this.stateDuration) {
      this.setState('sit', { bypassGuard: true });
    }
  }

  _updateBlink(dt, allowGlance) {
    if (this.blinkStep > 0) {
      this.blinkStepTimer -= dt;
      if (this.blinkStepTimer <= 0) {
        if (this.blinkStep === 1) { this.blinkStep = 2; this._setFrame(2); this.blinkStepTimer = 0.14 + Math.random() * 0.10; }
        else if (this.blinkStep === 2) { this.blinkStep = 3; this._setFrame(1); this.blinkStepTimer = 0.085; }
        else { this.blinkStep = 0; this._setFrame(0); this.blinkTimer = 2.6 + Math.random() * 4.8; }
      }
      return;
    }
    if (this.glanceTimer > 0) { this.glanceTimer -= dt; this._setFrame(3); if (this.glanceTimer <= 0) this._setFrame(0); return; }
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      if (allowGlance && Math.random() < 0.30) { this.glanceTimer = 1.2 + Math.random() * 1.6; this.blinkTimer = 2.2 + Math.random() * 3.5; }
      else { this.blinkStep = 1; this._setFrame(1); this.blinkStepTimer = 0.075; }
    }
  }
}

window.CatEngine = CatEngine;
