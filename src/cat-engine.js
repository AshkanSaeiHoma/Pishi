// British Shorthair Desktop Cat — Engine v5.3 (Modular Coordinator)
// Delegates brain, toys, interactions, and particles to src/engine/*.js
// Shared defaults, states, and posture tiers come from src/constants.js.

class CatEngine {
  constructor(manifest, audio, onStateChange, onStatusUpdate) {
    const C = window.CatConstants;
    this.constants = C;
    this.mods = window.CatEngineModules;
    this.manifest = manifest;
    this.audio = audio;
    this.onStateChange = onStateChange || (() => {});
    this.onStatusUpdate = onStatusUpdate || (() => {});

    this.config = { ...C.DEFAULT_CONFIG };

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
    this.perchWinVx = 0;
    this.perchWinVy = 0;
    this.slipVx = 0;
    this.lastEdgeUpdateAt = 0;
    this.crumbSpawnTimer = 0.65;
    // Windows UI Automation targets (buttons: close/min/max, tabs, taskbar items)
    this.uiTargets = this.mods.uiAwareness ? this.mods.uiAwareness.getEmptyTargets() : { hwnd: '', fg: false, buttons: [], tabs: [], taskbar: [] };
    this.uiTargetPending = null;
    this.uiJumpThenTarget = false;
    this.uiHighlight = null;
    this.uiCooldown = 14;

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
      hunger: 82,
      mood: 76,
      curiosity: isNight ? 38 : 66,
      groomNeed: 24,
      patience: 92,
      boredom: 16,
      bond: this.config.bond,
      arousal: 18,
    };
    this.restTime = 0;
    this.activeTime = 0;
    this.lastHighMotionAgo = 60;
    this.loafTime = 0;

    this.phase = isNight ? 'wind_down' : 'calm_perch';
    this.phaseTimer = 0;
    this.phaseDuration = this.mods.brain.rollPhaseDuration(this.phase);
    this.statusEmitTimer = 0.4;

    this.state = 'sit';
    this.stateTimer = 0;
    this.stateDuration = 14;
    this.animTime = 0;
    this.frameIndex = 0;
    this.frameFloat = 0;

    // Interactive props & toys
    this.foodBowl = null;
    this.yarnBall = null;
    this.laserMode = false;
    this.laserTrail = [];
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

    // Contextual dialogue bubble
    this.speechBubble = null;
    this.lastBubbleText = '';
    this.aiApp = null;
    this.aiFg = false;
    this.vibeCooldown = 7.0;
    this.lastPetAtAgo = 30.0;
    this.lateNightCooldown = 90.0;
    this.hungryBubbleCooldown = 45.0;

    // Motion channels
    this.breathPhase = 0;
    this.strideBobY = 0;
    this.bodyPitch = 0;
    this.wiggleX = 0;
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
    this.lastDragY = 0;
    this.dragVx = 0;
    this.dragVy = 0;
    this.tiltAngle = 0;
    this.tiltVel = 0;
    this.falling = false;
    this.fallStartY = 0;
    this.airTime = 0;
    this.lastThrowSpeed = 0;
    this.ledgeGrab = null;
    this.skidTimer = 0;
    this.skidNextFacing = null;
    this.skidDustTimer = 0;
    this.squash = 0;
    this.squashVel = 0;
    this.lungeX = 0;
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.petLeanAngle = 0;
    this.petLiftBias = 0;
    this.softBody = this.mods && this.mods.softBody ? this.mods.softBody.createSoftBodyState() : null;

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

  _enterPhase(nextPhase, clearQueue = false) {
    this.phase = nextPhase;
    this.phaseTimer = 0;
    this.phaseDuration = this.mods.brain.rollPhaseDuration(nextPhase);
    if (clearQueue) this.routineQueue = [];
    this._emitStatus();
  }

  _getPhaseLabel() {
    return this.constants.PHASE_LABELS[this.phase] || 'آرام';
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
    if (!this.perchWindowId) {
      this.y = mon.taskbarTop;
    }
  }

  applyConfig(cfg) {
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
    if (this.config.paused) {
      this.vx = 0;
      this.speedFactor = 0;
      this.audio && this.audio.stopPurr(0.25);
      this.audio && this.audio.stopEating(0.2);
    }
  }

  setWindowLedges(ledges, nowMs = Date.now()) {
    const prevLedges = this.windowLedges;
    const prevWin = this.perchWindowId ? prevLedges.find((w) => w.id === this.perchWindowId) : null;
    const dt = this.lastEdgeUpdateAt > 0
      ? Math.max(0.008, Math.min(0.12, (nowMs - this.lastEdgeUpdateAt) / 1000))
      : 0.016;
    this.lastEdgeUpdateAt = nowMs;

    this.windowLedges = Array.isArray(ledges) ? ledges : [];
    const phys = this.mods && this.mods.physics;

    if (this.foodBowl && !this.foodBowl.dragging && !this.foodBowl.falling && this.foodBowl.winId) {
      const prevBw = prevLedges.find((w) => w.id === this.foodBowl.winId);
      const bw = this.windowLedges.find((w) => w.id === this.foodBowl.winId);
      if (bw) {
        const dx = prevBw ? (bw.l - prevBw.l) : 0;
        const winVx = Number.isFinite(bw.vx) ? bw.vx : dx / dt;
        const winVy = Number.isFinite(bw.vy) ? bw.vy : (prevBw ? (bw.t - prevBw.t) / dt : 0);
        this.foodBowl.x += dx;
        this.foodBowl.y = bw.t;
        // Fast horizontal window drag slides the heavy ceramic bowl & sloshes kibble!
        if (Math.abs(winVx) > 260) {
          this.foodBowl.vx = (this.foodBowl.vx || 0) - Math.sign(winVx) * Math.min(260, (Math.abs(winVx) - 240) * 0.25);
          this.foodBowl.sloshVx = (this.foodBowl.sloshVx || 0) - winVx * 0.08;
        }
        // Sudden downward drop detaches bowl into free fall!
        if (winVy > 720) {
          this.foodBowl.winId = null;
          this.foodBowl.falling = true;
          this.foodBowl.vx = winVx * 0.25;
          this.foodBowl.vy = Math.max(40, winVy * 0.2);
        } else {
          const seg = phys ? phys.findSegmentForX(bw, this.foodBowl.x, 34 * this.config.scale) : null;
          if (!seg || seg.width < 70 * this.config.scale) {
            this.foodBowl.winId = null;
            this.foodBowl.falling = true;
            this.foodBowl.vy = 20;
          } else {
            this.foodBowl.x = Math.max(seg.left, Math.min(seg.right, this.foodBowl.x));
          }
        }
      } else {
        this.foodBowl.winId = null;
        this.foodBowl.falling = true;
        this.foodBowl.vy = 20;
      }
    }
    if (this.perchWindowId && !this.dragging && this.state !== 'jump') {
      const win = this.windowLedges.find((w) => w.id === this.perchWindowId);
      if (!win) {
        this.perchWindowId = null;
        this.perchWinVx = 0;
        this.perchWinVy = 0;
        this.falling = true;
        this.fallStartY = this.y;
        this.vy = 20;
      } else if (phys && prevWin) {
        const res = phys.applyPerchWindowPhysics(this, prevWin, win, dt);
        if (res.slipped && !res.detached) {
          this._spawnDust(0.55);
        } else if (res.detached) {
          this.perchWinVx = 0;
          this.perchWinVy = 0;
        }
      } else {
        const margin = 80 * this.config.scale;
        this.y = win.t;
        this.x = Math.max(win.l + margin, Math.min(win.r - margin, this.x));
      }
    }
  }

  setAiAppStatus(status) {
    this.aiApp = status && status.app ? status.app : null;
    this.aiFg = Boolean(status && status.fg);
  }

  setUiTargets(payload) {
    if (!payload || typeof payload !== 'object') return;
    this.uiTargets = {
      hwnd: String(payload.hwnd || ''),
      fg: Boolean(payload.fg),
      buttons: Array.isArray(payload.buttons) ? payload.buttons : [],
      tabs: Array.isArray(payload.tabs) ? payload.tabs : [],
      taskbar: Array.isArray(payload.taskbar) ? payload.taskbar : [],
    };
  }

  triggerPeekClose(manual = false) {
    return this.mods.uiAwareness ? this.mods.uiAwareness.triggerPeekClose(this, manual) : false;
  }

  triggerVibePlea(manual = false) {
    if (this.dragging || this.config.paused) return;
    if (!['sit', 'loaf', 'pet', 'swat', 'jump', 'eat'].includes(this.state)) {
      this.setState('sit', { bypassGuard: true, duration: 12.0 });
    } else if (this.state === 'sit') {
      this.glanceTimer = 0;
      this.blinkStep = 0;
      this._setFrame(0);
    }
    this._say('vibe', {
      duration: 6.8,
      meow: true,
      customText: manual ? 'وایب کدینگ کافیه یکمم به من توجه کن' : null,
    });
    const base = Math.max(30, this.config.vibeIntervalSec || 90);
    this.vibeCooldown = manual ? base : (base * (0.85 + Math.random() * 0.45));
  }

  // Delegated toys & food bowl actions
  dropFoodBowl() { this.mods.toys.dropFoodBowl(this); }
  toggleLaser() { this.mods.toys.toggleLaser(this); }
  toggleYarnBall() { this.mods.toys.toggleYarnBall(this); }
  stopAllToys() { this.mods.toys.stopAllToys(this); }

  // Delegated particle helpers
  _spawnHeart(big = false) { this.mods.particles.spawnHeart(this, big); }
  _spawnDust(strength = 1.0) { this.mods.particles.spawnDust(this, strength); }
  _spawnSwatBurst() { this.mods.particles.spawnSwatBurst(this); }
  _spawnAngerPulse() { this.mods.particles.spawnAngerPulse(this); }

  // Delegated interaction handlers
  onPokeClick(cx, cy) { this.mods.interactions.onPokeClick(this, cx, cy); }
  onPointerHoverMotion(cx, cy, isOverCat, dt) { this.mods.interactions.onPointerHoverMotion(this, cx, cy, isOverCat, dt); }
  startDrag(cursorX, cursorY, grabInfo = null) { this.mods.interactions.startDrag(this, cursorX, cursorY, grabInfo); }
  updateDrag(cursorX, cursorY, dt, smoothedVx = null, smoothedVy = null) { this.mods.interactions.updateDrag(this, cursorX, cursorY, dt, smoothedVx, smoothedVy); }
  endDrag(throwVx = 0, throwVy = 0) { this.mods.interactions.endDrag(this, throwVx, throwVy); }
  onDoubleClick() { this.mods.interactions.onDoubleClick(this); }

  _getSurfaceBounds() {
    const sc = this.config.scale;
    const margin = this.perchWindowId ? 82 * sc : 102 * sc;
    if (this.perchWindowId) {
      const win = this.windowLedges.find((w) => w.id === this.perchWindowId);
      if (win) {
        const phys = this.mods && this.mods.physics;
        if (phys) {
          const seg = phys.findSegmentForX(win, this.x, margin);
          if (seg && seg.width > margin * 1.45) {
            return { left: seg.left, right: seg.right, top: win.t, rawL: seg.rawL, rawR: seg.rawR, win };
          }
        }
        if (win.r - win.l > margin * 2.2) {
          return { left: win.l + margin, right: win.r - margin, top: win.t, rawL: win.l, rawR: win.r, win };
        }
      }
    }
    const ms = this.display.monitors || [];
    const minLeft = ms.length ? Math.min(...ms.map((m) => m.left)) : this.display.workLeft;
    const maxRight = ms.length ? Math.max(...ms.map((m) => m.right)) : this.display.workRight;
    const mon = this._monitorForX(this.x);
    return {
      left: minLeft + margin,
      right: Math.max(minLeft + margin, maxRight - margin),
      top: mon.taskbarTop,
      rawL: minLeft,
      rawR: maxRight,
      win: null,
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
    const candidates = this.windowLedges.filter((w) => w.id !== this.perchWindowId && w.r - w.l >= 280);
    if (candidates.length === 0) {
      if (this.perchWindowId) {
        const mon = this._monitorForX(this.x);
        this._startJump(
          Math.max(mon.left + 130 * sc, Math.min(mon.right - 130 * sc, this.x + (Math.random() < 0.5 ? -90 : 90))),
          mon.taskbarTop,
          null
        );
        return true;
      }
      return false;
    }
    candidates.sort((a, b) => (Math.abs((a.l + a.r) * 0.5 - this.x) + Math.abs(a.t - this.y)) - (Math.abs((b.l + b.r) * 0.5 - this.x) + Math.abs(b.t - this.y)));
    const win = candidates[0];
    const margin = 95 * sc;
    const destX = Math.max(win.l + margin, Math.min(win.r - margin, this.x));
    this._startJump(destX, win.t, win.id);
    return true;
  }

  _startJump(destX, destY, targetWinId) {
    this.perchWindowId = null;
    this.ledgeGrab = null;
    this.skidTimer = 0;
    this.facing = destX >= this.x ? 1 : -1;
    const sc = this.config.scale;
    const dyUp = Math.max(0, this.y - destY);
    const dxAbs = Math.abs(destX - this.x);
    const clearance = Math.max(54, Math.min(148, dyUp * 0.24 + dxAbs * 0.14 + 52)) * sc;
    const g = 1680 * sc;
    const phys = this.mods && this.mods.physics;
    const plan = phys
      ? phys.computeBallisticJump(this.x, this.y, destX, destY, g, clearance)
      : {
          sx: this.x, sy: this.y, ex: destX, ey: destY,
          apexY: Math.min(this.y, destY) - clearance, g,
          vx0: (destX - this.x) / 0.58, vy0: -560 * sc, flightDur: 0.58,
        };
    const crouchDur = Math.max(0.18, Math.min(0.34, 0.18 + (dyUp + clearance) / (2600 * sc)));
    this.jumpData = {
      phase: 'crouch',
      t: 0,
      crouchDur,
      flightDur: plan.flightDur,
      sx: plan.sx,
      sy: plan.sy,
      ex: plan.ex,
      ey: plan.ey,
      peakY: plan.apexY,
      g: plan.g,
      vx0: plan.vx0,
      vy0: plan.vy0,
      targetWinId,
    };
    this.jumpCooldown = 28 + Math.random() * 24;
    this.needs.arousal = Math.min(100, this.needs.arousal + 22);
    this.lastHighMotionAgo = 0;
    this.setState('jump', { bypassGuard: true });
  }

  _startLedgeGrab(grabInfo) {
    this.falling = false;
    this.jumpData = null;
    this.perchWindowId = grabInfo.win.id;
    this.facing = grabInfo.side === 'left' ? 1 : -1;
    this.visualFacing = this.facing;
    this.vx = 0;
    this.vy = 0;
    this.slipVx = 0;
    this.tiltAngle = 0;
    this.tiltVel = 0;
    this.x = grabInfo.edgeX + (grabInfo.side === 'left' ? -8 : 8) * this.config.scale;
    this.y = grabInfo.ledgeY;
    this.ledgeGrab = {
      phase: 'hang',
      t: 0,
      winId: grabInfo.win.id,
      side: grabInfo.side,
      edgeX: grabInfo.edgeX,
      ledgeY: grabInfo.ledgeY,
      climbX: grabInfo.climbX,
      prevWinX: grabInfo.win.l,
      prevWinY: grabInfo.win.t,
      swayOffset: grabInfo.side === 'left' ? -0.18 : 0.18,
    };
    this.audio && this.audio.playChirp(1.18);
    this._spawnDust(0.85);
    if (this.softBody && this.mods.softBody) {
      this.mods.softBody.impulse(this.softBody, { stretchVel: 2.2, lowerAngVel: grabInfo.side === 'left' ? -3.4 : 3.4 });
    }
    this.setState('ledge_grab', { bypassGuard: true });
  }

  _updateLedgeGrab(dt) {
    const lg = this.ledgeGrab;
    if (!lg) {
      this.setState('idle', { bypassGuard: true });
      return;
    }
    const win = this.windowLedges.find((w) => w.id === lg.winId);
    if (!win) {
      this.ledgeGrab = null;
      this.perchWindowId = null;
      this.falling = true;
      this.fallStartY = this.y;
      this.vy = 40;
      this.setState('picked', { bypassGuard: true });
      return;
    }
    const dx = win.l - lg.prevWinX;
    const dy = win.t - lg.prevWinY;
    lg.prevWinX = win.l;
    lg.prevWinY = win.t;
    lg.edgeX += dx;
    lg.climbX += dx;
    lg.ledgeY = win.t;
    this.x += dx;
    this.y = win.t;
    const winVy = Number.isFinite(win.vy) ? win.vy : dy / Math.max(0.01, dt);
    if (Math.abs(winVy) > 780 || Math.abs(dx / Math.max(0.01, dt)) > 1100) {
      this.ledgeGrab = null;
      this.perchWindowId = null;
      this.falling = true;
      this.fallStartY = this.y;
      this.vx = (Number.isFinite(win.vx) ? win.vx : dx / Math.max(0.01, dt)) * 0.4;
      this.vy = Math.max(60, winVy * 0.35);
      this._say('dropped', { duration: 2.8 });
      return;
    }
    lg.t += dt;
    lg.swayOffset *= Math.exp(-3.8 * dt);
    if (lg.phase === 'hang') {
      if (lg.t >= 0.42) {
        lg.phase = 'climb';
        lg.t = 0;
        this._spawnDust(0.95);
        this.audio && this.audio.playSoftTap();
      }
      return;
    }
    const u = Math.min(1, lg.t / 0.30);
    const ease = 1 - Math.pow(1 - u, 3);
    const startX = lg.edgeX + (lg.side === 'left' ? -8 : 8) * this.config.scale;
    this.x = startX + (lg.climbX - startX) * ease;
    this.y = lg.ledgeY - Math.sin(u * Math.PI) * 18 * this.config.scale;
    if (u >= 1) {
      this.x = lg.climbX;
      this.y = lg.ledgeY;
      this.ledgeGrab = null;
      this.squashVel = 2.4;
      this.audio && this.audio.playLand(0.8);
      this._spawnDust(0.85);
      if (this.softBody && this.mods.softBody) {
        this.mods.softBody.impulse(this.softBody, { stretchVel: -2.2 });
      }
      this._enterPhase('calm_perch', true);
      this.setState('sit', { bypassGuard: true, duration: 12.0 });
    }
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
    if (state === 'ledge_grab') return 'picked';
    if (state === 'picked') return 'picked';
    return state;
  }

  getAnimMeta(state = this.state) {
    return this.manifest.animations[this.getVisualKey(state)] || this.manifest.animations.sit;
  }

  _setFrame(nextFrame) {
    this.frameIndex = nextFrame;
    this.frameFloat = nextFrame;
  }

  _setFrameFloat(f, state = this.state) {
    const m = this.getAnimMeta(state);
    const maxF = Math.max(0, m.frameCount - 1);
    const clamped = m.interpLoop
      ? (((f % m.frameCount) + m.frameCount) % m.frameCount)
      : Math.max(0, Math.min(maxF, f));
    this.frameFloat = clamped;
    this.frameIndex = Math.max(0, Math.min(maxF, Math.floor(clamped)));
  }

  getInterpFactor(state = this.state) {
    const m = this.getAnimMeta(state);
    return (m && m.interpFactor > 1) ? m.interpFactor : 1;
  }

  getKeyframeFloat(state = this.state, frame = this.frameIndex) {
    return frame / this.getInterpFactor(state);
  }

  _setKeyframe(kf, state = this.state) {
    const m = this.getAnimMeta(state);
    const f = (m && m.interpFactor > 1) ? m.interpFactor : 1;
    const raw = kf * f;
    const idx = Math.round(raw);
    this.frameIndex = Math.max(0, Math.min(m.frameCount - 1, idx));
    this.frameFloat = this.frameIndex;
  }

  _setSegmentFrame(k0, k1, progress, state = this.state) {
    const m = this.getAnimMeta(state);
    const f = (m && m.interpFactor > 1) ? m.interpFactor : 1;
    const p = Math.max(0, Math.min(1, progress));
    const maxF = Math.max(0, m.frameCount - 1);
    const raw = Math.max(0, Math.min(maxF, (k0 + (k1 - k0) * p) * f));
    this.frameFloat = raw;
    this.frameIndex = Math.max(0, Math.min(maxF, Math.round(raw)));
  }

  _sampleCurve(arr, kf) {
    if (!Array.isArray(arr) || arr.length === 0) return 1.0;
    const n = arr.length;
    const wrapped = ((kf % n) + n) % n;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) % n;
    const frac = wrapped - i0;
    return arr[i0] * (1 - frac) + arr[i1] * frac;
  }

  getCurrentDrawInfo() {
    const meta = this.getAnimMeta(this.state);
    const key = this.getVisualKey(this.state);
    const isProfile = ['walk', 'run', 'idle', 'stretch', 'sniff', 'eat', 'pounce'].includes(key) || this.state === 'eat' || this.state === 'play_tap';
    const frame = Math.min(meta.frameCount - 1, Math.max(0, this.frameIndex));
    const factor = (meta && meta.interpFactor > 1) ? meta.interpFactor : 1;
    return {
      key,
      meta,
      frame,
      frameFloat: Number.isFinite(this.frameFloat) ? Math.min(meta.frameCount - 0.001, Math.max(0, this.frameFloat)) : frame,
      keyFrame: frame / factor,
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
      laserActive: Boolean(this.laserMode),
      ballActive: Boolean(this.yarnBall),
      paused: Boolean(this.config.paused),
    });
  }

  setState(next, opts = {}) {
    if (!this.constants.VALID_STATES.includes(next)) next = 'sit';

    if (!opts.manual && !opts.bypassGuard && next !== this.state && !['picked', 'pet', 'swat', 'play_tap', 'jump', 'eat'].includes(next)) {
      const bridge = this.mods.brain.enforcePostureSafety(this, this.state, next);
      if (bridge) {
        next = bridge.state;
        opts = { ...bridge.opts, bypassGuard: true };
      }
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
    this.frameFloat = 0;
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
      this._setKeyframe(1, 'eat');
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
      const baseN = m.baseFrameCount || m.frameCount;
      const baseFps = m.baseFps || m.fps;
      this.stateDuration = baseN / baseFps + 0.65;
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
      this.tapDir = opts.tapDir ?? (this.yarnBall && this.yarnBall.x >= this.x ? 1 : -1);
      this.facing = -this.tapDir;
      this.visualFacing = this.facing;
      this.tapBatted = false;
      this.tapTarget = opts.target || 'yarn';
      this.speedFactor = 0;
      this.vx = 0;
      this.frameIndex = 0;
      this._setKeyframe(2, 'swat');
      this.stateDuration = 0.46;
      this.needs.boredom = Math.max(0, this.needs.boredom - 12);
    } else if (next === 'jump') {
      this.stateDuration = 99;
      this._setKeyframe(1, 'jump');
    } else if (next === 'ledge_grab') {
      this.stateDuration = 99;
      this.frameIndex = 0;
      this.routineQueue = [];
    } else if (next === 'picked') {
      this.perchWindowId = null;
      this.jumpData = null;
      this.activeGoal = null;
      this.manualHold = 0;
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

  _updateJump(dt) {
    const j = this.jumpData;
    if (!j) { this.setState('idle', { bypassGuard: true }); return; }
    j.t += dt;
    const sc = this.config.scale;
    const crouchDur = j.crouchDur || 0.24;
    if (j.phase === 'crouch') {
      this._setKeyframe(1, 'jump');
      const u = Math.min(1, j.t / crouchDur);
      this.squash = Math.min(0.28, (0.18 + Math.abs(j.vy0 || 500) / (2800 * sc) * 0.10)) * Math.sin(u * Math.PI * 0.5);
      if (j.t >= crouchDur) {
        j.phase = 'flight';
        j.t = 0;
        this.squash = -0.14;
        this.squashVel = -1.8;
        if (this.softBody && this.mods.softBody) {
          this.mods.softBody.impulse(this.softBody, { stretchVel: 2.8, lagVx: -32 * sc });
        }
        this._spawnDust(1.1);
        this._setKeyframe(2, 'jump');
      }
      return;
    }
    if (j.phase === 'flight') {
      const t = Math.min(j.flightDur, j.t);
      const u = t / Math.max(0.05, j.flightDur);
      const g = j.g || 1680 * sc;
      const vx = j.vx0 ?? ((j.ex - j.sx) / Math.max(0.05, j.flightDur));
      const vy = (j.vy0 ?? -500 * sc) + g * t;
      this.x = j.sx + vx * t;
      this.y = j.sy + (j.vy0 ?? -500 * sc) * t + 0.5 * g * t * t;
      this.vx = vx;
      this.vy = vy;
      const rawSlope = Math.atan2(vy, Math.max(120 * sc, Math.abs(vx)));
      this.bodyPitch = Math.max(-0.34, Math.min(0.34, rawSlope * 0.45 * this.facing));
      this._setSegmentFrame(2, 4, u, 'jump');
      if (u >= 1) {
        const impactVy = Math.abs(vy);
        this.x = j.ex;
        this.y = j.ey;
        this.vx = 0;
        this.vy = 0;
        this.perchWindowId = j.targetWinId;
        this.bodyPitch = 0;
        this.squashVel = Math.min(4.4, 2.2 + impactVy / (420 * sc));
        if (this.softBody && this.mods.softBody) {
          this.mods.softBody.impulse(this.softBody, { stretchVel: -Math.min(4.0, 2.0 + impactVy / (480 * sc)) });
        }
        if (Math.abs(vx) > 220 * sc) {
          this.slipVx = Math.max(-180 * sc, Math.min(180 * sc, vx * 0.28));
        }
        this.audio && this.audio.playLand(Math.min(1.25, 0.75 + impactVy / (900 * sc)));
        this._spawnDust(Math.min(1.5, 0.9 + impactVy / (850 * sc)));
        j.phase = 'land';
        j.t = 0;
        this._setKeyframe(4, 'jump');
      }
      return;
    }
    if (j.phase === 'land') {
      this._setSegmentFrame(4, 5, Math.min(1, j.t / 0.16), 'jump');
      if (j.t >= 0.22) {
        this.jumpData = null;
        if (this.uiJumpThenTarget && this.uiTargetPending && this.mods.uiAwareness) {
          this.mods.uiAwareness.onReachedUiTarget(this);
          return;
        }
        this._enterPhase('calm_perch', true);
        this.setState('sit', { bypassGuard: true, duration: 14.0 });
      }
    }
  }

  update(dt) {
    dt = Math.min(0.05, Math.max(0.001, dt));
    if (this.speechBubble) {
      this.speechBubble.age += dt;
      if (this.speechBubble.age >= this.speechBubble.duration) this.speechBubble = null;
    }
    this.mods.particles.updateParticles(this, dt);
    if (this.mods.uiAwareness) this.mods.uiAwareness.updateUiHighlight(this, dt);

    if (this.config.paused && !this.dragging) {
      this.tiltAngle *= Math.exp(-10 * dt);
      return;
    }

    if (this.yarnBatCooldown > 0) this.yarnBatCooldown = Math.max(0, this.yarnBatCooldown - dt);
    if (this.laserPounceCooldown > 0) this.laserPounceCooldown = Math.max(0, this.laserPounceCooldown - dt);
    if (this.laserTurnCooldown > 0) this.laserTurnCooldown = Math.max(0, this.laserTurnCooldown - dt);
    if (!this.config.paused) {
      if (this.mods.toys.updateFoodBowl) this.mods.toys.updateFoodBowl(this, dt);
      this.mods.toys.updateYarnBall(this, dt);
      this.mods.toys.updateLaserChase(this, dt);
    }

    const turnSpeed = 11.5;
    if (Math.abs(this.facing - this.visualFacing) > 0.01) {
      const dir = this.facing > this.visualFacing ? 1 : -1;
      this.visualFacing += dir * turnSpeed * dt;
      if ((dir > 0 && this.visualFacing > this.facing) || (dir < 0 && this.visualFacing < this.facing)) {
        this.visualFacing = this.facing;
      }
    }

    const targetShadowW = this.state === 'jump' ? 0 : (this.getAnimMeta(this.state).shadowWidth || 0);
    this.curShadowW += (targetShadowW - this.curShadowW) * Math.min(1, dt * 6.5);

    this.squashVel += -this.squash * 190 * dt;
    this.squashVel *= Math.exp(-15 * dt);
    this.squash += this.squashVel * dt;
    if (Math.abs(this.squash) < 0.001 && Math.abs(this.squashVel) < 0.005) { this.squash = 0; this.squashVel = 0; }
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);

    if (this.dragging) {
      this.breathPhase += dt * 1.4;
      if (this.softBody && this.mods.softBody) this.mods.softBody.stepSoftBody(this, dt);
      return;
    }
    if (this.state === 'ledge_grab') {
      this._updateLedgeGrab(dt);
      if (this.softBody && this.mods.softBody) this.mods.softBody.stepSoftBody(this, dt);
      return;
    }
    if (this.state === 'jump') {
      this._updateJump(dt);
      if (this.softBody && this.mods.softBody) this.mods.softBody.stepSoftBody(this, dt);
      return;
    }

    if (this.falling) {
      const sc = this.config.scale;
      const prevX = this.x;
      const prevY = this.y;
      const ms = this.display.monitors || [];
      const minX = (ms.length ? Math.min(...ms.map((m) => m.left)) : 0) + 46 * sc;
      const maxX = (ms.length ? Math.max(...ms.map((m) => m.right)) : this.display.width) - 46 * sc;

      this.airTime = (this.airTime || 0) + dt;
      const gravity = 1750 * sc;
      const termVel = 1480 * sc;
      const dragRate = this.vy > 0 ? 0.55 + Math.min(0.95, this.vy / termVel) * 1.15 : 0.35;
      this.vy += gravity * dt;
      this.vy *= Math.exp(-dragRate * 0.28 * dt);
      if (this.vy > termVel) this.vy = termVel;
      this.y += this.vy * dt;

      if (Math.abs(this.vx) > 2) {
        this.x += this.vx * dt;
        this.vx *= Math.exp(-0.55 * dt);
        if (this.x < minX) {
          this.x = minX;
          this.vx = Math.abs(this.vx) * 0.48;
          this.tiltVel += 2.2;
          this.squashVel = 1.6;
          this._spawnDust(0.6);
          this.audio && this.audio.playSoftTap();
        } else if (this.x > maxX) {
          this.x = maxX;
          this.vx = -Math.abs(this.vx) * 0.48;
          this.tiltVel -= 2.2;
          this.squashVel = 1.6;
          this._spawnDust(0.6);
          this.audio && this.audio.playSoftTap();
        }
      }

      // Cat Righting Reflex: initial tumble smoothly corrects back toward paws-down!
      const bankTarget = Math.max(-0.20, Math.min(0.20, this.vx * 0.00028 * Math.exp(-this.airTime * 1.6)));
      const rightingK = 14.0 + Math.min(26.0, this.airTime * 32.0);
      const rightingD = 6.2;
      this.tiltVel += (rightingK * (bankTarget - this.tiltAngle) - rightingD * this.tiltVel) * dt;
      this.tiltAngle += this.tiltVel * dt;

      if (this.config.perchOnWindows) {
        const phys = this.mods && this.mods.physics;
        if (phys && phys.detectLedgeGrab && this.vy > 0 && Math.abs(this.vx) < 780 * sc) {
          const grab = phys.detectLedgeGrab(this.windowLedges, prevX, prevY, this.x, this.y, this.vx, this.vy, sc);
          if (grab) {
            this._startLedgeGrab(grab);
            if (this.softBody && this.mods.softBody) this.mods.softBody.stepSoftBody(this, dt);
            return;
          }
        }
        const sorted = [...this.windowLedges].sort((a, b) => a.t - b.t);
        for (const w of sorted) {
          const segs = phys ? phys.getWalkableSegments(w) : [[w.l, w.r]];
          const hit = segs.some(([sl, sr]) => sr - sl >= 110 * sc && this.x >= sl + 36 * sc && this.x <= sr - 36 * sc);
          if (hit && prevY <= w.t + 10 && this.y >= w.t && this.vy >= 0) {
            const impactVy = this.vy;
            const impactVx = this.vx;
            this.y = w.t;
            this.vx = 0;
            this.vy = 0;
            this.slipVx = Math.max(-360 * sc, Math.min(360 * sc, impactVx * 0.44));
            this.perchWindowId = w.id;
            this.falling = false;
            this.airTime = 0;
            this.tiltAngle = 0;
            this.tiltVel = 0;
            const energySquash = Math.min(4.8, 1.8 + (impactVy * impactVy) / (420000 * sc * sc));
            this.squashVel = energySquash;
            if (this.softBody && this.mods.softBody) {
              this.mods.softBody.impulse(this.softBody, { stretchVel: -Math.min(4.2, energySquash * 0.85), lagVx: impactVx * 0.14 });
            }
            this.audio && this.audio.playLand(Math.min(1.25, 0.72 + impactVy / (920 * sc)));
            this._spawnDust(Math.min(1.5, 0.85 + impactVy / (820 * sc)));
            this._enterPhase('calm_perch', true);
            this.setState('sit', { bypassGuard: true });
            return;
          }
        }
      }

      const mon = this._monitorForX(this.x);
      if (this.y >= mon.taskbarTop) {
        const impactVy = this.vy;
        const impactVx = this.vx;
        this.y = mon.taskbarTop;
        this.vx = 0;
        this.vy = 0;
        this.slipVx = Math.max(-420 * sc, Math.min(420 * sc, impactVx * 0.48));
        this.tiltAngle = 0;
        this.tiltVel = 0;
        this.falling = false;
        this.airTime = 0;
        const dropHeight = Math.max(0, mon.taskbarTop - this.fallStartY);
        const energySquash = Math.min(5.0, 2.0 + (impactVy * impactVy) / (400000 * sc * sc));
        this.squashVel = energySquash;
        if (this.softBody && this.mods.softBody) {
          this.mods.softBody.impulse(this.softBody, { stretchVel: -Math.min(4.5, energySquash * 0.90), lagVx: impactVx * 0.16 });
        }
        this.audio && this.audio.playLand(Math.min(1.35, 0.72 + impactVy / (900 * sc)));
        this._spawnDust(Math.min(1.6, 0.85 + impactVy / (720 * sc)));
        if (dropHeight > 220 || this.dragSwingAccum > 2.2 || (this.lastThrowSpeed || 0) > 680 * sc) {
          this.needs.mood = Math.max(10, this.needs.mood - 12);
          this.needs.bond = Math.max(10, this.needs.bond - 1.0);
          this._say('dropped', { duration: 3.4 });
          this._enterPhase('cooldown', true);
          this.setState(Math.random() < 0.42 ? 'swat' : 'sit', { grumpy: true, bypassGuard: true });
        } else {
          this._enterPhase('calm_perch', true);
          this.setState('sit', { bypassGuard: true });
        }
        this.lastThrowSpeed = 0;
        return;
      }
      if (this.softBody && this.mods.softBody) this.mods.softBody.stepSoftBody(this, dt);
      return;
    }

    if (this.mods.physics) this.mods.physics.stepCatSlip(this, dt);
    if (this.falling) return;

    this.tiltAngle *= Math.exp(-10 * dt);
    if (this.config.paused) return;

    this.mods.brain.updateNeeds(this, dt);
    this.statusEmitTimer -= dt;
    if (this.statusEmitTimer <= 0) { this.statusEmitTimer = 2.0; this._emitStatus(); }

    const breathSpeed = (this.state === 'sleep' || this.state === 'sleep_curled') ? 0.24
      : (this.state === 'loaf' || this.state === 'belly' ? 0.30 : (this.state === 'pet' ? 0.38 : 0.34));
    this.breathPhase += dt * breathSpeed * Math.PI * 2;

    this.stateTimer += dt;
    this.animTime += dt;
    if (this.manualHold > 0) this.manualHold = Math.max(0, this.manualHold - dt);

    const sc = this.config.scale;
    const sb = this._getSurfaceBounds();
    const walkSeq = this.constants.WALK_SEQUENCE;
    const petSeq = this.constants.PET_SEQUENCE;
    this.strideBobY *= Math.exp(-12 * dt);
    this.bodyPitch *= Math.exp(-10 * dt);
    this.wiggleX *= Math.exp(-14 * dt);

    if (this.state === 'walk') {
      const m = this.getAnimMeta('walk');
      const walkF = (m.interpFactor > 1) ? m.interpFactor : 1;
      const walkFps = m.fps * Math.max(0.72, Math.min(1.15, this.speedFactor * this.walkSpeedScale));
      const useInterpLoop = walkF > 1 && Boolean(m.interpLoop);
      if (useInterpLoop) {
        const rawF = (this.animTime * walkFps) % m.frameCount;
        this._setFrameFloat(rawF, 'walk');
      } else {
        this._setFrame(walkSeq[Math.floor(this.animTime * walkFps) % walkSeq.length]);
      }
      const fIdx = this.frameIndex;
      const strideCurves = this.constants.WALK_STRIDE_SPEED || [1, 1, 1, 1, 1, 1, 1];
      const kf = fIdx / walkF;
      const strideMul = useInterpLoop ? this._sampleCurve(strideCurves, kf) : (strideCurves[fIdx % strideCurves.length] ?? 1.0);
      let desiredFactor = this.walkSpeedScale;
      if (this.stateTimer < 0.42) desiredFactor *= (this.stateTimer / 0.42);
      if (this.stateDuration - this.stateTimer < 0.55) {
        desiredFactor = Math.min(desiredFactor, Math.max(0.18, ((this.stateDuration - this.stateTimer) / 0.55) * this.walkSpeedScale));
      }
      if (this.targetX !== null && !this.laserMode) {
        const distLeft = Math.abs(this.targetX - this.x);
        if (distLeft < 95 * sc) desiredFactor = Math.min(desiredFactor, Math.max(0.22, (distLeft / (95 * sc)) * this.walkSpeedScale));
        if (distLeft <= 18 * sc) { this.x = this.targetX; this.targetX = null; this.mods.brain.chooseNextState(this); return; }
      }
      this.speedFactor += (desiredFactor - this.speedFactor) * Math.min(1, dt * 4.5);
      const cycleLen = useInterpLoop ? m.frameCount : walkSeq.length;
      const phase = (this.animTime * walkFps) * (Math.PI * 2 / cycleLen);
      this.strideBobY = Math.abs(Math.sin(phase)) * -1.8 * sc * Math.min(1, this.speedFactor);
      this.bodyPitch = Math.sin(phase * 2) * 0.005 * this.facing * Math.min(1, this.speedFactor);
      this.vx = this.facing * 94 * sc * strideMul * this.speedFactor;
      this.x += this.vx * dt;
      if (!this.perchWindowId) this.y = this._monitorForX(this.x).taskbarTop;
      if (this.x <= sb.left || this.x >= sb.right) {
        const hitRight = this.x >= sb.right;
        const stepDir = hitRight ? 1 : -1;
        if (this.perchWindowId && sb.win && this.config.perchOnWindows && this.jumpCooldown <= 24 && this.mods.physics && !this.activeGoal) {
          const step = this.mods.physics.findAdjacentHigherStep(this.windowLedges, sb.win, hitRight ? sb.rawR : sb.rawL, stepDir, sc);
          if (step && Math.random() < 0.42) {
            this._startJump(step.destX, step.destY, step.win.id);
            return;
          }
        }
        if (hitRight) { this.x = sb.right; this.facing = -1; this.targetX = null; }
        else { this.x = sb.left; this.facing = 1; this.targetX = null; }
      }
      if (this.perchWindowId && sb.win && this.mods.physics && !this.activeGoal && this.targetX === null) {
        const cb = this.mods.physics.getCaptionButtonsSafeSpan(sb.win, sc);
        if (cb && this.x > cb.l && this.x < cb.r && Math.random() < dt * 0.45 && (this.config.sassiness ?? 50) > 62) {
          this.setState('play_tap', { tapDir: 1, target: 'ui', bypassGuard: true });
          return;
        }
      }
    } else if (this.state === 'run') {
      const m = this.getAnimMeta('run');
      const runF = (m.interpFactor > 1) ? m.interpFactor : 1;
      if (this.skidTimer > 0) {
        this.skidTimer = Math.max(0, this.skidTimer - dt);
        this.vx *= Math.exp(-8.5 * dt);
        this.x = Math.max(sb.left + 8, Math.min(sb.right - 8, this.x + this.vx * dt));
        this.bodyPitch = -Math.sign(this.vx || this.facing) * 0.085;
        this._setKeyframe(0, 'run');
        this.skidDustTimer -= dt;
        if (this.skidDustTimer <= 0) { this.skidDustTimer = 0.085; this._spawnDust(0.75); }
        if (this.skidTimer <= 0 && this.skidNextFacing !== null) {
          this.facing = this.skidNextFacing;
          this.skidNextFacing = null;
          this.speedFactor = 0.25;
        }
      } else {
        const phaseF = (this.animTime * m.fps) % m.frameCount;
        const rIdx = Math.floor(phaseF);
        if (runF > 1 && m.interpLoop) this._setFrameFloat(phaseF, 'run');
        else this._setFrame(rIdx);
        const kf = phaseF / runF;
        const runCurves = this.constants.RUN_STRIDE_SPEED || [0.85, 1.0, 1.32, 1.0, 0.85, 0.98];
        const leapBoost = runF > 1 ? this._sampleCurve(runCurves, kf) : (runCurves[rIdx % runCurves.length] ?? 1.0);
        const distToEdge = this.facing > 0 ? (sb.right - this.x) : (this.x - sb.left);
        let desiredRun = Math.min(1, this.stateTimer / 0.28);
        if (distToEdge < 180 * sc) desiredRun = Math.min(desiredRun, Math.max(0.32, distToEdge / (180 * sc)));
        this.speedFactor += (desiredRun - this.speedFactor) * Math.min(1, dt * 9);
        if (kf >= 1.7 && kf <= 3.2) {
          const u = (kf - 1.7) / 1.5;
          this.strideBobY = -Math.sin(u * Math.PI) * 10 * sc;
          this.bodyPitch = Math.cos(u * Math.PI) * -0.045 * this.facing;
        } else {
          this.strideBobY = 0;
          this.bodyPitch = 0.015 * this.facing;
        }
        this.vx = this.facing * 242 * sc * leapBoost * this.speedFactor;
        this.x += this.vx * dt;
        if (!this.perchWindowId) this.y = this._monitorForX(this.x).taskbarTop;
        if (this.x <= sb.left + 8) {
          this.x = sb.left + 8;
          this.slipVx = 45 * sc;
          this._spawnDust(0.9);
          this.stateTimer = this.stateDuration;
        } else if (this.x >= sb.right - 8) {
          this.x = sb.right - 8;
          this.slipVx = -45 * sc;
          this._spawnDust(0.9);
          this.stateTimer = this.stateDuration;
        }
      }
    } else if (this.state === 'eat') {
      if (this.foodBowl) {
        this.foodBowl.fill = Math.max(0, 1.0 - this.stateTimer / this.stateDuration);
        this.facing = this.foodBowl.x >= this.x ? 1 : -1;
        this.crumbSpawnTimer -= dt;
        if (this.crumbSpawnTimer <= 0 && this.mods.particles.spawnKibbleCrumb) {
          this.crumbSpawnTimer = 0.48 + Math.random() * 0.55;
          this.mods.particles.spawnKibbleCrumb(this, this.foodBowl.x, this.foodBowl.y);
        }
      }
      this._setKeyframe(1, 'eat');
      this.strideBobY = Math.sin(this.animTime * 4.8) * 0.9 * sc;
      this.vx = 0;
    } else if (this.state === 'pounce') {
      const t = this.stateTimer;
      if (t < 0.45) this._setKeyframe(0, 'pounce');
      else if (t < 1.35) {
        this._setKeyframe(1, 'pounce');
        this.wiggleX = Math.sin(t * 28) * 3.2 * sc;
        if (!this.pounceChattered && t > 0.65) { this.pounceChattered = true; this.audio && this.audio.playChatter(); }
      } else if (t < 1.58) {
        this._setSegmentFrame(1, 2, (t - 1.35) / 0.23, 'pounce');
        this.x = Math.max(sb.left, Math.min(sb.right, this.x + this.facing * 185 * sc * dt));
      } else if (t < 1.90) {
        this._setSegmentFrame(2, 4, (t - 1.58) / 0.32, 'pounce');
        const u = (t - 1.58) / 0.32;
        this.strideBobY = -Math.sin(u * Math.PI) * 34 * sc;
        this.x = Math.max(sb.left, Math.min(sb.right, this.x + this.facing * 260 * sc * dt));
      } else if (t < 2.22) {
        this._setSegmentFrame(4, 5, (t - 1.90) / 0.32, 'pounce');
        if (!this.pounceLanded) { this.pounceLanded = true; this.squashVel = 2.6; this.audio && this.audio.playLand(0.85); this._spawnDust(0.95); }
      } else this._setKeyframe(5, 'pounce');
      this.vx = 0;
    } else if (this.state === 'sniff') {
      const t = this.stateTimer;
      if (t < 0.55) this._setSegmentFrame(0, 1, t / 0.55, 'sniff');
      else if (t < 1.55) {
        this._setSegmentFrame(1, 2, (t - 0.55) / 1.0, 'sniff');
        if (!this.sniffPlayed) { this.sniffPlayed = true; this.audio && this.audio.playSniff(); }
      } else if (t < 2.55) this._setSegmentFrame(2, 3, (t - 1.55) / 1.0, 'sniff');
      else this._setKeyframe(3, 'sniff');
      this.vx = 0;
    } else if (this.state === 'belly') {
      const t = this.stateTimer;
      if (t < 0.8) this._setSegmentFrame(0, 1, t / 0.8, 'belly');
      else if (t < 1.8) this._setSegmentFrame(1, 2, (t - 0.8) / 1.0, 'belly');
      else if (t < this.stateDuration - 3.6) this._setKeyframe(2, 'belly');
      else this._setSegmentFrame(2, 3, Math.min(1, (t - (this.stateDuration - 3.6)) / 1.4), 'belly');
      this.vx = 0;
    } else if (this.state === 'stretch') {
      const t = this.stateTimer;
      if (t < 0.48) this._setSegmentFrame(0, 1, t / 0.48, 'stretch');
      else if (t < 0.95) this._setSegmentFrame(1, 2, (t - 0.48) / 0.47, 'stretch');
      else if (t < 1.85) this._setSegmentFrame(2, 3, (t - 0.95) / 0.90, 'stretch');
      else if (t < 2.95) this._setSegmentFrame(3, 4, (t - 1.85) / 1.10, 'stretch');
      else if (t < 3.65) this._setSegmentFrame(4, 5, (t - 2.95) / 0.70, 'stretch');
      else this._setKeyframe(5, 'stretch');
      this.vx = 0;
    } else if (this.state === 'groom') {
      const m = this.getAnimMeta('groom');
      const gf = (this.animTime * m.fps) % m.frameCount;
      if (m.interpFactor > 1 && m.interpLoop) this._setFrameFloat(gf, 'groom');
      else this._setFrame(Math.floor(gf));
      this.vx = 0;
    } else if (this.state === 'yawn') {
      const m = this.getAnimMeta('yawn');
      const yf = Math.min(m.frameCount - 1, this.animTime * m.fps);
      if (m.interpFactor > 1) this._setFrameFloat(yf, 'yawn');
      else this._setFrame(Math.floor(yf));
      this.vx = 0;
    } else if (this.state === 'pet') {
      const m = this.getAnimMeta('pet');
      const petF = (m.interpFactor > 1) ? m.interpFactor : 1;
      const baseN = m.baseFrameCount || 4;
      const segF = this.animTime * 0.68;
      const si = Math.floor(segF) % petSeq.length;
      const rawFrac = segF - Math.floor(segF);
      // Dwell lovingly on each crisp real photo pose, gliding swiftly past mid-transition frames!
      const frac = rawFrac < 0.36 ? 0 : (rawFrac > 0.72 ? 1 : Math.pow((rawFrac - 0.36) / 0.36, 2) * (3 - 2 * ((rawFrac - 0.36) / 0.36)));
      if (petF > 1 && m.interpLoop) {
        let k0 = petSeq[si];
        let k1 = petSeq[(si + 1) % petSeq.length];
        if (k0 === 0 && k1 === baseN - 1) k0 = baseN;
        else if (k0 === baseN - 1 && k1 === 0) k1 = baseN;
        const raw = (((k0 + (k1 - k0) * frac) * petF) % m.frameCount + m.frameCount) % m.frameCount;
        const prevKey = Math.round(this.frameIndex / petF) % baseN;
        this._setFrameFloat(raw, 'pet');
        const nextKey = Math.round(this.frameIndex / petF) % baseN;
        if (nextKey !== prevKey) this.squashVel = 0.42;
      } else {
        const f = petSeq[si];
        if (f !== this.frameIndex) this.squashVel = 0.42;
        this._setFrame(f);
      }
      this.vx = 0;
      this.heartSpawnTimer -= dt;
      if (this.heartSpawnTimer <= 0) { this._spawnHeart(); this.heartSpawnTimer = 0.58 + Math.random() * 0.42; }
    } else if (this.state === 'play_tap') {
      const t = this.stateTimer;
      const d = this.tapDir;
      this._setKeyframe(2, 'swat');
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
      if (t < 0.42) { this._setKeyframe(0, 'swat'); this.lungeX = Math.sin(t * 50) * 1.2 * sc; if (!this.swatGrowled) { this.swatGrowled = true; this.audio && this.audio.playGrowl(); } }
      else if (t < 0.82) { this._setSegmentFrame(0, 1, Math.min(1, (t - 0.42) / 0.16), 'swat'); this.lungeX = Math.sin(t * 62) * 1.6 * sc; if (!this.swatHissed) { this.swatHissed = true; this.audio && this.audio.playHiss(); } }
      else if (t < 1.05) { this._setSegmentFrame(1, 2, (t - 0.82) / 0.23, 'swat'); this.lungeX = 9.5 * sc * ((t - 0.82) / 0.23); this.bodyPitch = 0.045; }
      else if (t < 1.32) {
        this._setSegmentFrame(2, 3, Math.min(1, (t - 1.05) / 0.10), 'swat');
        const p = Math.min(1, (t - 1.05) / 0.085);
        this.lungeX = (9.5 - 31 * p) * sc;
        this.bodyPitch = -0.055 * (1 - p * 0.5);
        if (!this.swatHit) { this.swatHit = true; this.shakeTime = 0.16; this.shakeAmp = 4.2 * sc; this.audio && this.audio.playSwat(); this._spawnSwatBurst(); }
      } else { this._setSegmentFrame(3, 0, Math.min(1, (t - 1.32) / 0.22), 'swat'); this.lungeX *= Math.exp(-12 * dt); }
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
    } else {
      this.vx = 0;
      this.frameIndex = 0;
    }

    if (this.softBody && this.mods.softBody) {
      this.mods.softBody.stepSoftBody(this, dt);
    }

    if (['swat', 'play_tap', 'yawn', 'stretch', 'sniff', 'pounce', 'eat'].includes(this.state) && this.stateTimer >= this.stateDuration) {
      if (this.state === 'play_tap' && (this.yarnBall || this.laserMode)) {
        this.facing = this.tapDir;
        this.visualFacing = this.tapDir;
        this.setState('idle', { duration: 0.35, bypassGuard: true });
      } else {
        this.mods.brain.chooseNextState(this);
      }
    } else if (this.config.autonomous && this.manualHold <= 0 && !['pet', 'eat', 'play_tap'].includes(this.state) && this.stateTimer >= this.stateDuration && !this.laserMode) {
      this.mods.brain.chooseNextState(this);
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
    if (this.glanceTimer > 0) {
      this.glanceTimer -= dt;
      this._setFrame(3);
      if (this.glanceTimer <= 0) this._setFrame(0);
      return;
    }
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      if (allowGlance && Math.random() < 0.30) {
        this.glanceTimer = 1.2 + Math.random() * 1.6;
        this.blinkTimer = 2.2 + Math.random() * 3.5;
      } else {
        this.blinkStep = 1;
        this._setFrame(1);
        this.blinkStepTimer = 0.075;
      }
    }
  }
}

window.CatEngine = CatEngine;
