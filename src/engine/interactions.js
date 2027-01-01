// Pointer interaction heuristics: petting, belly trap, poke/swat, AFK detection, drag & double-click.

(function initInteractionsModule(root) {
  root.CatEngineModules = root.CatEngineModules || {};

  function onPokeClick(engine, cx, cy) {
    if (engine.dragging || engine.state === 'swat' || engine.state === 'jump' || engine.state === 'eat' || engine.config.paused) return;
    engine.pokeCount += 1;
    engine.pokeResetTimer = 2.2;
    engine.needs.patience = Math.max(0, engine.needs.patience - 18);
    engine.needs.mood = Math.max(10, engine.needs.mood - 6);
    engine.swatCursorTarget = { x: cx, y: cy };
    const sassMul = 0.3 + ((engine.config.sassiness ?? 50) / 100) * 1.4;
    if (engine.pokeCount >= 2 || (Math.random() < 0.28 * sassMul && engine.swatCooldown <= 0)) {
      engine.setState('swat', { bypassGuard: true });
    } else if (engine.state === 'sit') {
      engine.grumpyTimer = 1.25;
      engine._setFrame(4);
      engine.audio && engine.audio.playGrowl();
    }
  }

  function onPointerHoverMotion(engine, cx, cy, isOverCat, dt) {
    if (engine.lastCursorX < 0) {
      engine.lastCursorX = cx;
      engine.lastCursorY = cy;
      return;
    }
    const moveDist = Math.hypot(cx - engine.lastCursorX, cy - engine.lastCursorY);
    if (engine.laserMode && moveDist > 1) {
      engine.laserTrail.push({ x: cx, y: cy, age: 0 });
      if (engine.laserTrail.length > 14) engine.laserTrail.shift();
    }
    if (moveDist > 4) {
      if (engine.wasUserAfk && engine.userIdleSeconds > 95) {
        engine.wasUserAfk = false;
        engine._say('afkReturn', { duration: 4.5, meow: engine.needs.bond > 55 });
        if (['sleep', 'sleep_curled', 'loaf'].includes(engine.state)) {
          engine._enterPhase('waking_up', true);
          engine.routineQueue = [{ state: 'yawn' }, { state: 'stretch' }, { state: 'sit' }];
          engine.setState('loaf', { duration: 6.0, bypassGuard: true });
        } else if (engine.state === 'sit') {
          engine.glanceTimer = 2.0;
        }
      }
      engine.cursorMovedRecently = 2.6;
      engine.userIdleSeconds = 0;
    } else {
      engine.cursorMovedRecently = Math.max(0, engine.cursorMovedRecently - dt);
      engine.userIdleSeconds += dt;
      if (engine.userIdleSeconds > 95) engine.wasUserAfk = true;
    }

    engine.lastCursorX = cx;
    engine.lastCursorY = cy;

    if (engine.moodCooldown > 0) engine.moodCooldown = Math.max(0, engine.moodCooldown - dt);
    if (engine.swatCooldown > 0) engine.swatCooldown = Math.max(0, engine.swatCooldown - dt);
    if (engine.cursorVisitCooldown > 0) engine.cursorVisitCooldown = Math.max(0, engine.cursorVisitCooldown - dt);
    if (engine.jumpCooldown > 0) engine.jumpCooldown = Math.max(0, engine.jumpCooldown - dt);
    if (engine.pokeResetTimer > 0) {
      engine.pokeResetTimer -= dt;
      if (engine.pokeResetTimer <= 0) engine.pokeCount = 0;
    }

    if (engine.laserMode || engine.dragging || engine.config.paused || engine.falling || engine.state === 'jump' || engine.state === 'eat') {
      engine.wasOverCat = false;
      return;
    }

    if (isOverCat) {
      engine.hoverTime += dt;
      engine.hoverAwayTime = 0;
      engine.swatCursorTarget = { x: cx, y: cy };
      const sc = engine.config.scale;
      const relY = (engine.y - cy) / (208 * sc);
      const bellyKf = engine.getKeyframeFloat ? engine.getKeyframeFloat('belly') : engine.frameIndex;
      const inBellyTrap = (engine.state === 'belly' && bellyKf >= 1.65 && bellyKf <= 2.45);
      const isGentleStroke = (moveDist >= 2 && moveDist <= 28);
      const isRoughShake = (moveDist > 38);
      if (isRoughShake) engine.shakeAccum += dt * 3.0;
      else engine.shakeAccum = Math.max(0, engine.shakeAccum - dt * 0.9);
      if (engine.state === 'swat') return;
      if (engine.shakeAccum > 0.38 && engine.swatCooldown <= 0) {
        engine.setState('swat', { bypassGuard: true });
        return;
      }

      if (engine.state === 'pet') {
        engine.petSessionTime += dt;
        const relX = Math.max(-1, Math.min(1, (cx - engine.x) / (86 * sc)));
        engine.petLeanAngle += (relX * 0.024 - engine.petLeanAngle) * Math.min(1, dt * 4.2);
        engine.petLiftBias += ((relY > 0.68 ? 0.004 : 0) - engine.petLiftBias) * Math.min(1, dt * 4.0);
        if (isGentleStroke && !inBellyTrap) {
          engine.needs.mood = Math.min(100, engine.needs.mood + dt * 3.8);
          engine.needs.bond = Math.min(100, engine.needs.bond + dt * 0.65);
          engine.needs.patience = Math.max(0, engine.needs.patience - dt * 2.8);
        } else if (inBellyTrap) {
          engine.needs.patience = Math.max(0, engine.needs.patience - dt * 16.0);
        } else {
          engine.needs.patience = Math.max(0, engine.needs.patience - dt * 1.6);
        }
        if ((engine.petSessionTime > engine.petTolerance || engine.needs.patience <= 6) && !engine.manualHold && engine.swatCooldown <= 0) {
          engine.setState('swat', { bypassGuard: true });
        }
        return;
      }

      if (engine.state === 'belly' && engine.hoverTime >= 0.25 && engine.moodCooldown <= 0) {
        if (engine.needs.bond >= 72 && Math.random() < 0.65) {
          if (engine._setKeyframe) engine._setKeyframe(3, 'belly');
          else engine._setFrame(3);
          engine.audio && engine.audio.startPurr();
          engine._spawnHeart();
          engine.needs.mood = Math.min(100, engine.needs.mood + 6);
        } else if (engine.swatCooldown <= 0) {
          engine.setState('swat', { bypassGuard: true, reason: 'belly' });
        }
        engine.moodCooldown = 1.8;
        return;
      }

      if (engine.hoverTime >= 0.24 && engine.moodCooldown <= 0 && engine.state !== 'picked') {
        if (engine.swatCooldown > 0.8 && engine.state === 'sit') {
          engine.grumpyTimer = Math.max(engine.grumpyTimer, 0.9);
          return;
        }
        const sassMul = 0.25 + ((engine.config.sassiness ?? 50) / 100) * 1.5;
        const isAsleep = (engine.state === 'sleep' || engine.state === 'sleep_curled');
        const bondDiscount = (engine.needs.bond / 100) * 0.14;
        let angryChance = (0.14 + (1 - engine.needs.mood / 100) * 0.36 - bondDiscount) * sassMul;
        if (isAsleep) angryChance += 0.18;
        if (inBellyTrap) angryChance += 0.20;
        angryChance = Math.max(0.03, Math.min(0.75, angryChance));
        if (Math.random() < angryChance && engine.swatCooldown <= 0) {
          engine.setState('swat', { bypassGuard: true, reason: inBellyTrap ? 'belly' : 'normal' });
        } else {
          engine.setState('pet', { bypassGuard: true });
        }
        engine.moodCooldown = 1.6;
      }
      engine.wasOverCat = true;
    } else {
      engine.hoverTime = 0;
      engine.hoverAwayTime += dt;
      engine.shakeAccum = Math.max(0, engine.shakeAccum - dt * 1.4);
      engine.petLeanAngle *= Math.exp(-6 * dt);
      engine.petLiftBias *= Math.exp(-6 * dt);
      engine.wasOverCat = false;
      engine.needs.patience = Math.min(100, engine.needs.patience + dt * 5.2);
      if (engine.config.followCursor && engine.state === 'sit' && engine.grumpyTimer <= 0 && engine.blinkStep === 0) {
        const dist = Math.hypot(cx - engine.x, cy - (engine.y - 120 * engine.config.scale));
        if (dist < 420 && dist > 105 && cx > engine.x + 35 && engine.cursorMovedRecently > 1.8) {
          engine.glanceTimer = Math.max(engine.glanceTimer, 0.9);
        }
      }
      if (engine.state === 'pet' && engine.hoverAwayTime > 0.72 && engine.manualHold <= 0) {
        engine.setState('sit', { bypassGuard: true, duration: 12.0 });
      }
      if (engine.state === 'belly' && engine.hoverAwayTime > 0.6) {
        engine.audio && engine.audio.stopPurr(0.45);
      }
    }
  }

  function startDrag(engine, cursorX, cursorY, grabInfo = null) {
    engine.dragging = true;
    engine.falling = false;
    engine.perchWindowId = null;
    engine.jumpData = null;
    engine.ledgeGrab = null;
    engine.skidTimer = 0;
    engine.vy = 0;
    engine.vx = 0;
    engine.dragVx = 0;
    engine.dragVy = 0;
    engine.airTime = 0;
    engine.lastThrowSpeed = 0;
    engine.dragSwingAccum = 0;
    engine.dragOffsetX = engine.x - cursorX;
    engine.dragOffsetY = engine.y - cursorY;
    engine.lastDragX = cursorX;
    engine.lastDragY = cursorY;
    if (engine.softBody && engine.mods && engine.mods.softBody) {
      const gu = grabInfo && Number.isFinite(grabInfo.normU) ? grabInfo.normU : 0.48;
      // Map grab height slightly toward picked.webp scruff/chest band for realistic hold
      const rawV = grabInfo && Number.isFinite(grabInfo.normV) ? grabInfo.normV : 0.28;
      const gv = Math.max(0.16, Math.min(0.56, rawV * 0.72 + 0.08));
      engine.mods.softBody.setGrabAnchor(engine.softBody, gu, gv);
    }
    engine.setState('picked', { bypassGuard: true });
    engine.audio && engine.audio.stopPurr(0.2);
    engine.audio && engine.audio.stopEating(0.15);
  }

  function updateDrag(engine, cursorX, cursorY, dt, smoothedVx = null, smoothedVy = null) {
    if (!engine.dragging) return;
    const safeDt = Math.max(0.004, dt || 0.016);
    const dx = cursorX - engine.lastDragX;
    const dy = cursorY - (engine.lastDragY ?? cursorY);
    engine.lastDragX = cursorX;
    engine.lastDragY = cursorY;
    const estVx = smoothedVx !== null ? smoothedVx : dx / safeDt;
    const estVy = smoothedVy !== null ? smoothedVy : dy / safeDt;
    engine.dragVx = estVx;
    engine.dragVy = estVy;
    engine.dragSwingAccum += Math.hypot(dx, dy * 0.5) * 0.007;
    // With Canvas +y down, rotating a hanging vector (0, +1) by +angle swings bottom LEFT (lagging behind rightward hand!)
    const targetAngle = Math.max(-0.14, Math.min(0.14, estVx * 0.00012));
    engine.tiltVel += (targetAngle - engine.tiltAngle) * 44 * safeDt;
    engine.tiltVel *= Math.exp(-7.2 * safeDt);
    engine.tiltAngle += engine.tiltVel * safeDt;
    engine.x = Math.max(30, Math.min(engine.display.width - 30, cursorX + engine.dragOffsetX));
    const mon = engine._monitorForX(engine.x);
    engine.y = Math.max(mon.top + 110 * engine.config.scale, Math.min(mon.taskbarTop, cursorY + engine.dragOffsetY));
  }

  function endDrag(engine, throwVx = 0, throwVy = 0) {
    if (!engine.dragging) return;
    engine.dragging = false;
    const sc = engine.config.scale;
    const rawVx = Number.isFinite(throwVx) ? throwVx : (engine.dragVx || 0);
    const rawVy = Number.isFinite(throwVy) ? throwVy : (engine.dragVy || 0);
    const maxVx = 1350 * sc;
    const maxVyUp = 980 * sc;
    const maxVyDown = 880 * sc;
    const vx = Math.max(-maxVx, Math.min(maxVx, rawVx * 0.78));
    const vy = Math.max(-maxVyUp, Math.min(maxVyDown, rawVy * 0.62));
    const throwSpeed = Math.hypot(vx, vy);
    engine.dragVx = 0;
    engine.dragVy = 0;
    engine.airTime = 0;
    engine.lastThrowSpeed = throwSpeed;

    // Gentle placement onto a nearby visible window ledge!
    if (engine.config.perchOnWindows && throwSpeed < 340 * sc) {
      const phys = engine.mods && engine.mods.physics;
      for (const w of engine.windowLedges) {
        const segs = phys ? phys.getWalkableSegments(w) : [[w.l, w.r]];
        const onSeg = segs.some(([sl, sr]) => sr - sl >= 110 * sc && engine.x >= sl + 36 * sc && engine.x <= sr - 36 * sc);
        if (onSeg && engine.y >= w.t - 58 * sc && engine.y <= w.t + 38 * sc) {
          engine.perchWindowId = w.id;
          engine.y = w.t;
          engine.vx = 0;
          engine.vy = 0;
          engine.slipVx = vx * 0.42;
          engine.tiltAngle = 0;
          engine.tiltVel = 0;
          engine.squashVel = 2.4;
          engine.audio && engine.audio.playLand(0.8);
          engine._spawnDust(0.8);
          engine._enterPhase('calm_perch', true);
          engine.setState('sit', { bypassGuard: true });
          return;
        }
      }
    }

    const mon = engine._monitorForX(engine.x);
    if (engine.y < mon.taskbarTop - 4 || vy < -140 * sc) {
      engine.falling = true;
      engine.fallStartY = engine.y;
      engine.vx = vx;
      engine.vy = vy < -60 * sc ? vy : Math.max(55, vy);
      engine.tiltVel += Math.max(-3.6, Math.min(3.6, vx * 0.0022));
      if (engine.softBody && engine.mods && engine.mods.softBody) {
        engine.mods.softBody.impulse(engine.softBody, { stretchVel: vy < -180 * sc ? 2.4 : 0.8 });
      }
    } else {
      engine.vx = 0;
      engine.vy = 0;
      engine.slipVx = Math.max(-360 * sc, Math.min(360 * sc, vx * 0.48));
      engine._enterPhase('calm_perch', true);
      engine.setState('sit', { bypassGuard: true });
      engine.tiltAngle = 0;
      engine.tiltVel = 0;
      engine.squashVel = Math.min(3.8, 2.2 + Math.abs(vy) / (450 * sc));
      if (Math.abs(vx) > 200 * sc) engine._spawnDust(0.75);
    }
  }

  function onDoubleClick(engine) {
    if (engine.dragging) return;
    const sassMul = 0.25 + ((engine.config.sassiness ?? 50) / 100) * 1.4;
    if (Math.random() < 0.20 * sassMul && engine.swatCooldown <= 0) {
      engine.setState('swat', { bypassGuard: true });
      return;
    }
    engine.audio && engine.audio.playChirp();
    if (engine.state === 'sleep' || engine.state === 'sleep_curled' || engine.state === 'loaf') {
      engine._enterPhase('waking_up', true);
      engine.routineQueue = [{ state: 'yawn' }, { state: 'stretch' }, { state: 'sit' }];
      engine.setState('loaf', { duration: 6.0, bypassGuard: true });
    } else if (engine.state === 'sit') {
      engine._enterPhase('play_zoomies', true);
      engine.setState('pounce', { bypassGuard: true });
    } else {
      engine.triggerZoomies();
    }
  }

  root.CatEngineModules.interactions = {
    onPokeClick,
    onPointerHoverMotion,
    startDrag,
    updateDrag,
    endDrag,
    onDoubleClick,
  };
})(typeof window !== 'undefined' ? window : globalThis);
