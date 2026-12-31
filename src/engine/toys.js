// Interactive props & toys: ceramic food bowl, bouncing yarn ball physics, and red laser pointer.

(function initToysModule(root) {
  root.CatEngineModules = root.CatEngineModules || {};

  function syncToysActive(engine) {
    const active = Boolean(engine.laserMode || engine.yarnBall);
    if (active === engine.lastToysActive) return;
    engine.lastToysActive = active;
    if (typeof window !== 'undefined' && window.desktopCat && window.desktopCat.setToysActive) {
      window.desktopCat.setToysActive(active);
    }
  }

  function dropFoodBowl(engine) {
    if (engine.dragging || engine.config.paused) return;
    if (engine.laserMode) {
      engine.laserMode = false;
      engine.laserTrail = [];
      syncToysActive(engine);
    }
    const sc = engine.config.scale;
    const sb = engine._getSurfaceBounds();
    const goRight = (sb.right - engine.x) >= (engine.x - sb.left);
    const offset = goRight ? 165 * sc : -165 * sc;
    const bx = Math.max(sb.left + 20, Math.min(sb.right - 20, engine.x + offset));
    const targetX = bx + (goRight ? -78 * sc : 78 * sc);
    // Drop bowl physically from slightly above so it lands with a soft clink & kibble pop!
    engine.foodBowl = {
      x: bx,
      y: Math.max(24, sb.top - 115 * sc),
      fill: 1.0,
      winId: engine.perchWindowId,
      vx: 0,
      vy: 40 * sc,
      falling: true,
      dragging: false,
      dragOffX: 0,
      dragOffY: 0,
      sloshX: 0,
      sloshVx: 0,
      tilt: 0,
      bounceCount: 0,
      clinked: false,
    };
    engine.audio && engine.audio.playChirp(1.12);
    engine._say('hungry', { duration: 3.2, customText: 'آخ جون غذا! دارم میام!' });
    engine.routineQueue = [];
    engine.setState('walk', { targetX, goal: 'eat_bowl', speedScale: 1.08, bypassGuard: true });
  }

  function updateFoodBowl(engine, dt) {
    const f = engine.foodBowl;
    if (!f) return;
    const sc = engine.config.scale;
    const ms = engine.display.monitors || [];
    const minX = (ms.length ? Math.min(...ms.map((m) => m.left)) : 0) + 42 * sc;
    const maxX = (ms.length ? Math.max(...ms.map((m) => m.right)) : engine.display.width) - 42 * sc;

    // Spring-damper kibble mound slosh driven by horizontal acceleration/velocity!
    const sloshTarget = Math.max(-9 * sc, Math.min(9 * sc, -(f.vx || 0) * 0.022));
    f.sloshVx = (f.sloshVx || 0) + (85 * (sloshTarget - (f.sloshX || 0)) - 9.5 * (f.sloshVx || 0)) * dt;
    f.sloshX = Math.max(-12 * sc, Math.min(12 * sc, (f.sloshX || 0) + f.sloshVx * dt));
    f.tilt = Math.max(-0.18, Math.min(0.18, (f.vx || 0) * 0.00035));

    if (f.dragging) return;

    const phys = engine.mods && engine.mods.physics;
    const rects = phys ? phys.collectCollisionRects(engine.windowLedges, engine.config.perchOnWindows) : [];
    const prevY = f.y;
    const mon = engine._monitorForX(f.x);
    let floorY = mon.taskbarTop;
    let landedWinId = null;

    if (f.falling || Math.abs(f.vy || 0) > 1 || Math.abs(f.vx || 0) > 2) {
      f.vy = (f.vy || 0) + 1480 * dt;
      f.x += (f.vx || 0) * dt;
      f.y += f.vy * dt;

      if (f.x < minX) { f.x = minX; f.vx = Math.abs(f.vx || 0) * 0.36; }
      if (f.x > maxX) { f.x = maxX; f.vx = -Math.abs(f.vx || 0) * 0.36; }

      if (engine.config.perchOnWindows) {
        for (let i = 0; i < rects.length; i++) {
          const rc = rects[i];
          const segs = rc.segments || [[rc.l, rc.r]];
          const onTop = segs.some(([sl, sr]) => f.x >= sl + 18 * sc && f.x <= sr - 18 * sc);
          if (onTop && prevY <= rc.t + 12 && f.y >= rc.t && f.vy >= 0) {
            floorY = rc.t;
            landedWinId = rc.winId;
            break;
          }
        }
      }

      if (f.y >= floorY) {
        const impact = Math.abs(f.vy || 0);
        f.y = floorY;
        f.winId = landedWinId;
        if (impact > 120) {
          f.vy = -impact * 0.24;
          f.vx = (f.vx || 0) * 0.62;
          f.bounceCount = (f.bounceCount || 0) + 1;
          engine.audio && engine.audio.playLand(Math.min(0.85, 0.32 + impact / 720));
          // Pop a couple playful roasted kibble pellets on hard bowl drop!
          if (f.fill > 0.25 && engine.mods.particles.spawnKibbleCrumb && impact > 240) {
            const count = impact > 520 ? 3 : 2;
            for (let k = 0; k < count; k++) engine.mods.particles.spawnKibbleCrumb(engine, f.x, f.y);
          }
          f.sloshVx = (f.sloshVx || 0) + (Math.random() - 0.5) * 90 * sc;
        } else {
          f.vy = 0;
          f.falling = false;
          f.vx = (f.vx || 0) * Math.exp(-9.5 * dt);
          if (Math.abs(f.vx) < 3) f.vx = 0;
        }
      }
    } else if (f.winId) {
      // Check if bowl slid off window edge
      const bw = engine.windowLedges.find((w) => w.id === f.winId);
      if (!bw) {
        f.winId = null;
        f.falling = true;
      } else {
        const seg = phys ? phys.findSegmentForX(bw, f.x, 18 * sc) : null;
        if (!seg || seg.width < 58 * sc) {
          f.winId = null;
          f.falling = true;
        } else {
          f.y = bw.t;
        }
      }
    }
  }

  function toggleLaser(engine) {
    engine.laserMode = !engine.laserMode;
    engine.laserTrail = [];
    engine.laserTargetX = engine.lastCursorX >= 0 ? engine.lastCursorX : engine.x;
    engine.lastLaserRawX = engine.laserTargetX;
    engine.laserVelX = 0;
    engine.laserTurnCooldown = 0;
    engine.laserPounceCooldown = 0.25;
    if (engine.laserMode) {
      engine.needs.boredom = 0;
      engine.needs.arousal = Math.max(engine.needs.arousal, 45);
      engine._enterPhase('play_zoomies', true);
      engine.audio && engine.audio.playChirp(1.15);
      engine._say('laser', { duration: 4.0 });
    } else {
      engine._enterPhase('cooldown', true);
      engine.setState('idle', { bypassGuard: true, duration: 4.0 });
    }
    syncToysActive(engine);
    engine._emitStatus();
  }

  function toggleYarnBall(engine) {
    if (engine.yarnBall) {
      engine.yarnBall = null;
      if (engine.state === 'run' || engine.state === 'pounce') {
        engine._enterPhase('cooldown', true);
        engine.setState('idle', { bypassGuard: true });
      }
      syncToysActive(engine);
      engine._emitStatus();
      return;
    }
    const sc = engine.config.scale;
    const sb = engine._getSurfaceBounds();
    const dropX = Math.max(sb.left + 40, Math.min(sb.right - 40, engine.x + (Math.random() < 0.5 ? -210 : 210) * sc));
    const dropY = Math.max(40, sb.top - 180 * sc);
    const phys = engine.mods && engine.mods.physics;
    const rope = phys ? phys.createYarnRope(dropX - 18 * sc, dropY + 8 * sc, sc, 12) : null;
    engine.yarnBall = {
      x: dropX,
      y: dropY,
      floorY: sb.top,
      vx: (dropX > engine.x ? -1 : 1) * 165 * sc,
      vy: -80,
      omega: (dropX > engine.x ? -1 : 1) * 4.2,
      rot: 0,
      r: 22 * sc,
      dragging: false,
      ropeDraggingIdx: -1,
      ropeGrabX: 0,
      ropeGrabY: 0,
      dragOffX: 0,
      dragOffY: 0,
      lastX: dropX,
      lastY: dropY,
      rope,
    };
    engine.needs.boredom = 0;
    engine._enterPhase('play_zoomies', true);
    engine.audio && engine.audio.playChirp(1.1);
    engine._say('ball', { duration: 4.0 });
    syncToysActive(engine);
    engine._emitStatus();
  }

  function stopAllToys(engine) {
    if (engine.laserMode) engine.laserMode = false;
    engine.laserTrail = [];
    engine.yarnBall = null;
    syncToysActive(engine);
    engine._emitStatus();
  }

  function updateYarnBall(engine, dt) {
    const b = engine.yarnBall;
    if (!b) return;
    const phys = engine.mods && engine.mods.physics;
    const ms = engine.display.monitors || [];
    const minX = (ms.length ? Math.min(...ms.map((m) => m.left)) : 0) + b.r;
    const maxX = (ms.length ? Math.max(...ms.map((m) => m.right)) : engine.display.width) - b.r;
    const surfaces = phys
      ? phys.collectCollisionSurfaces(engine.windowLedges, ms, engine.config.perchOnWindows)
      : [];
    const rects = phys && phys.collectCollisionRects
      ? phys.collectCollisionRects(engine.windowLedges, engine.config.perchOnWindows)
      : [];

    if (!b.dragging) {
      const mon = engine._monitorForX(b.x);
      let floorY = mon.taskbarTop;
      const prevX = b.x;
      const prevY = b.y;
      b.vy += 1250 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Air spin decay + physical rotation driven by angular velocity omega!
      if (!Number.isFinite(b.omega)) b.omega = (b.vx || 0) / Math.max(10, b.r);
      b.omega *= Math.exp(-0.35 * dt);
      b.rot += b.omega * dt;

      let hitWindow = false;
      if (phys && phys.resolveBallWindowCollisions && rects.length > 0) {
        const col = phys.resolveBallWindowCollisions(b, prevX, prevY, rects, dt, 0.64, 0.36);
        if (col.hitTop) {
          floorY = b.y + b.r;
          hitWindow = true;
          if (col.impactSpeed > 95) {
            engine.audio && engine.audio.playLand(Math.min(0.8, col.impactSpeed / 520));
          }
        } else if (col.hitSide && col.impactSpeed > 90) {
          engine.audio && engine.audio.playSoftTap();
        }
      }
      b.floorY = floorY;

      if (!hitWindow && b.y + b.r >= floorY) {
        b.y = floorY - b.r;
        const impact = Math.abs(b.vy);
        if (impact > 90) {
          b.vy = -impact * 0.62;
          // Tangential spin-to-velocity friction bite on taskbar!
          const slip = b.vx - b.omega * b.r;
          const maxJ = impact * 1.62 * 0.34;
          const j = Math.max(-maxJ, Math.min(maxJ, slip * 0.45));
          b.vx -= j;
          b.omega += (j / Math.max(8, b.r)) * 1.55;
          engine.audio && engine.audio.playLand(Math.min(0.8, impact / 500));
        } else {
          b.vy = 0;
          const rollingDiff = b.vx - b.omega * b.r;
          b.vx -= rollingDiff * Math.min(1, dt * 7.5);
          b.vx *= Math.exp(-1.75 * dt);
          b.omega = b.vx / Math.max(8, b.r);
        }
      }
      if (b.x < minX) {
        b.x = minX;
        b.vx = Math.abs(b.vx) * 0.72;
        b.omega -= (b.vy / Math.max(8, b.r)) * 0.25;
      }
      if (b.x > maxX) {
        b.x = maxX;
        b.vx = -Math.abs(b.vx) * 0.72;
        b.omega += (b.vy / Math.max(8, b.r)) * 0.25;
      }
    }

    // Two-way Verlet wool rope colliding against top AND vertical edges of visible windows!
    if (phys) {
      if (!b.rope) b.rope = phys.createYarnRope(b.x, b.y, engine.config.scale, 12);
      const anchorAngle = b.rot + Math.PI * 0.78;
      const anchorX = b.x + Math.cos(anchorAngle) * (b.r * 0.88);
      const anchorY = b.y + Math.sin(anchorAngle) * (b.r * 0.88);
      const draggingTip = Number.isInteger(b.ropeDraggingIdx) && b.ropeDraggingIdx > 0;
      const pull = phys.stepYarnRope(
        b.rope,
        anchorX,
        anchorY,
        b.vx || 0,
        surfaces,
        minX - b.r,
        maxX + b.r,
        dt,
        rects,
        {
          twoWay: true,
          grabbedIdx: draggingTip ? b.ropeDraggingIdx : -1,
          grabX: b.ropeGrabX || 0,
          grabY: b.ropeGrabY || 0,
        }
      );
      if (!b.dragging && pull && (pull.fx !== 0 || pull.fy !== 0)) {
        b.vx += pull.fx * dt * (draggingTip ? 3.8 : 1.0);
        b.vy += pull.fy * dt * (draggingTip ? 3.8 : 1.0);
      }
    }

    if (b.dragging) return;

    const distX = b.x - engine.x;
    const absDx = Math.abs(distX);
    const sc = engine.config.scale;
    const canReact = !engine.dragging && !['picked', 'ledge_grab', 'jump', 'eat', 'swat', 'play_tap'].includes(engine.state) && engine.activeGoal !== 'eat_bowl';
    if (canReact && Math.abs(b.y - engine.y) < 240 * sc && !engine.laserMode) {
      const reach = 108 * sc;
      // Check if trailing wool string tip is closer for a cute paw flick!
      let ropeNear = false;
      if (b.rope && Array.isArray(b.rope.nodes) && b.rope.nodes.length >= 6) {
        const tip = b.rope.nodes[b.rope.nodes.length - 1];
        if (Math.abs(tip.x - engine.x) <= reach * 0.92 && Math.abs(tip.y - engine.y) < 95 * sc && engine.yarnBatCooldown <= 0) {
          ropeNear = true;
          engine.yarnBatCooldown = 0.55;
          // Flick the wool tail sideways playfully!
          tip.ox = tip.x - (tip.x >= engine.x ? 1 : -1) * 14 * sc;
          tip.oy = tip.y + 8 * sc;
          engine.setState('play_tap', { tapDir: tip.x >= engine.x ? 1 : -1, target: 'yarn', bypassGuard: true });
        }
      }
      if (!ropeNear && absDx <= reach && Math.abs(b.y - engine.y) < 115 * sc && engine.yarnBatCooldown <= 0) {
        engine.yarnBatCooldown = 0.42;
        engine.setState('play_tap', { tapDir: distX >= 0 ? 1 : -1, target: 'yarn', bypassGuard: true });
      } else if (!ropeNear && absDx > reach) {
        const dir = distX >= 0 ? 1 : -1;
        const wantRun = absDx > 210 * sc;
        if (!['walk', 'run'].includes(engine.state)) {
          engine.setState(wantRun ? 'run' : 'walk', { dir, duration: 2.0, speedScale: 1.25, bypassGuard: true });
        } else {
          if (engine.state === 'run' && dir !== engine.facing && Math.abs(engine.vx || 0) > 135 * sc && !engine.skidTimer) {
            engine.skidTimer = 0.22;
            engine.skidNextFacing = dir;
            engine.skidDustTimer = 0;
          } else if (!engine.skidTimer) {
            engine.facing = dir;
          }
          if (wantRun && engine.state === 'walk') {
            engine.setState('run', { dir, duration: 2.0, bypassGuard: true });
          } else if (!wantRun && absDx < 150 * sc && engine.state === 'run' && !engine.skidTimer) {
            engine.setState('walk', { dir, duration: 1.4, speedScale: 1.15, bypassGuard: true });
          }
          if (engine.stateDuration - engine.stateTimer < 0.45) engine.stateDuration = engine.stateTimer + 1.2;
        }
      }
    }
  }

  function updateLaserChase(engine, dt) {
    for (let i = engine.laserTrail.length - 1; i >= 0; i--) {
      engine.laserTrail[i].age += dt;
      if (engine.laserTrail[i].age > 0.28) engine.laserTrail.splice(i, 1);
    }
    if (!engine.laserMode || engine.lastCursorX < 0 || engine.dragging || ['jump', 'eat', 'picked', 'swat', 'play_tap'].includes(engine.state) || engine.activeGoal === 'eat_bowl') {
      return;
    }
    const sc = engine.config.scale;
    if (engine.laserTargetX === null) engine.laserTargetX = engine.lastCursorX;
    if (engine.lastLaserRawX === null) engine.lastLaserRawX = engine.lastCursorX;
    const rawVelX = (engine.lastCursorX - engine.lastLaserRawX) / Math.max(0.012, dt);
    engine.lastLaserRawX = engine.lastCursorX;
    engine.laserVelX += (rawVelX - engine.laserVelX) * Math.min(1, dt * 8.0);
    const alpha = Math.min(1, dt * 7.2);
    engine.laserTargetX += (engine.lastCursorX - engine.laserTargetX) * alpha;

    const dx = engine.laserTargetX - engine.x;
    const absDx = Math.abs(dx);
    const desiredDir = dx >= 0 ? 1 : -1;
    const cursorSpeed = Math.abs(engine.laserVelX);

    if (desiredDir !== engine.facing && absDx > 92 * sc && engine.laserTurnCooldown <= 0) {
      if (engine.state === 'run' && Math.abs(engine.vx || 0) > 130 * sc && !engine.skidTimer) {
        engine.skidTimer = 0.24;
        engine.skidNextFacing = desiredDir;
        engine.skidDustTimer = 0;
        engine.laserTurnCooldown = 0.40;
      } else {
        engine.facing = desiredDir;
        engine.laserTurnCooldown = 0.28;
      }
    }

    if (engine.state === 'pounce') return;

    if (absDx > 175 * sc) {
      if (engine.state !== 'run') {
        engine.setState('run', { dir: engine.facing, duration: 2.0, bypassGuard: true });
      } else if (engine.stateDuration - engine.stateTimer < 0.45) {
        engine.stateDuration = engine.stateTimer + 1.4;
      }
      engine.targetX = engine.laserTargetX;
    } else if (absDx > 78 * sc) {
      if (engine.state !== 'walk' && engine.state !== 'run') {
        engine.setState('walk', { dir: engine.facing, duration: 1.6, speedScale: 1.24, bypassGuard: true });
      } else if (engine.state === 'run' && absDx < 125 * sc && engine.laserTurnCooldown <= 0) {
        engine.setState('walk', { dir: engine.facing, duration: 1.4, speedScale: 1.15, bypassGuard: true });
      } else if (engine.stateDuration - engine.stateTimer < 0.4) {
        engine.stateDuration = engine.stateTimer + 1.2;
      }
      engine.targetX = engine.laserTargetX;
    } else {
      if (cursorSpeed < 560 * sc && engine.laserPounceCooldown <= 0) {
        engine.laserPounceCooldown = 1.45;
        if (Math.random() < 0.38) {
          engine.setState('play_tap', { tapDir: desiredDir, target: 'laser', bypassGuard: true });
        } else {
          engine.setState('pounce', { dir: desiredDir, bypassGuard: true });
        }
      } else if (!['idle', 'sit'].includes(engine.state)) {
        engine.setState('idle', { duration: 1.2, bypassGuard: true });
      }
    }
  }

  root.CatEngineModules.toys = {
    syncToysActive,
    dropFoodBowl,
    updateFoodBowl,
    toggleLaser,
    toggleYarnBall,
    stopAllToys,
    updateYarnBall,
    updateLaserChase,
  };
})(typeof window !== 'undefined' ? window : globalThis);
