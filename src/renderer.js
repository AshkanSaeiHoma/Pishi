// British Shorthair Desktop Cat — HiDPI Adaptive-FPS Renderer v5.2
// - Adaptive FPS (60+ active / ~22 resting / 0 paused) + dirty-rect clearing
// - Zero-GPU-readback 1/4-res 1-bit alpha hitmasks for O(1) cursor hit-testing
// - Offscreen-cached ceramic food bowl & woven yarn ball sphere
// - Frosted dark-glass RTL Persian contextual speech bubble + local Vazirmatn

(async function boot() {
  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d', { alpha: true });
  const glCanvas = document.getElementById('gl-stage');
  const webglMesh = (glCanvas && window.CatEngineModules && window.CatEngineModules.webglMesh)
    ? window.CatEngineModules.webglMesh.createMeshRenderer(glCanvas)
    : null;
  let lastSimDt = 0.016;

  const HIT_MASK_STEP = 4;
  const REST_FRAME_MS = 16; // Keep ~60 FPS even during calm resting for silky tail/ear/glint motion (0% when paused)

  let dpr = window.devicePixelRatio || 1;
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let forceFullClear = true;
  let prevDirtyRect = null;
  let needsRedraw = true;
  let lastRenderAt = 0;
  let rafId = null;
  let loopReady = false;

  function resizeCanvas() {
    dpr = window.devicePixelRatio || 1;
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (webglMesh) webglMesh.resize(viewW, viewH, dpr);
    forceFullClear = true;
    prevDirtyRect = null;
    needsRedraw = true;
  }
  resizeCanvas();
  window.addEventListener('resize', () => { resizeCanvas(); wakeLoop(); });

  if (document.fonts && document.fonts.load) {
    document.fonts.load('600 15px Vazirmatn').catch(() => {});
  }

  let manifest;
  try {
    const manifestRes = await fetch('../assets/sprites/manifest.json');
    if (!manifestRes.ok) throw new Error(`HTTP ${manifestRes.status}`);
    manifest = await manifestRes.json();
  } catch (err) {
    console.error('Failed to load sprite manifest:', err);
    return;
  }

  // Load auto-detected per-frame anatomical landmarks (tail chain, ear hinges, eyes, belly, legs)
  if (webglMesh && webglMesh.setRigData) {
    try {
      const rigRes = await fetch('../assets/sprites/rig.json');
      if (rigRes.ok) webglMesh.setRigData(await rigRes.json());
    } catch (err) {
      console.warn('Rig landmark file unavailable; using fallback zones:', err);
    }
  }

  const images = {};
  const hitMasks = {};

  function buildHitMask(img) {
    const mw = Math.max(1, Math.ceil(img.width / HIT_MASK_STEP));
    const mh = Math.max(1, Math.ceil(img.height / HIT_MASK_STEP));
    const mc = document.createElement('canvas');
    mc.width = mw;
    mc.height = mh;
    const mctx = mc.getContext('2d', { willReadFrequently: true });
    mctx.imageSmoothingEnabled = true;
    mctx.drawImage(img, 0, 0, mw, mh);
    const data = mctx.getImageData(0, 0, mw, mh).data;
    const bits = new Uint8Array(Math.ceil((mw * mh) / 8));
    for (let i = 0, total = mw * mh; i < total; i++) {
      if (data[i * 4 + 3] > 28) {
        bits[i >> 3] |= 1 << (i & 7);
      }
    }
    return { w: mw, h: mh, bits };
  }

  await Promise.all(
    Object.entries(manifest.animations).map(([key, meta]) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        images[key] = img;
        if (webglMesh) webglMesh.uploadTexture(key, img);
        try {
          hitMasks[key] = buildHitMask(img);
        } catch (err) {
          console.warn('Hitmask build failed for', key, err);
        }
        resolve();
      };
      img.onerror = (err) => {
        console.error('Failed to load sprite:', key, meta.file, err);
        resolve();
      };
      img.src = meta.file;
    }))
  );

  if (Object.keys(images).length === 0) {
    console.error('No sprites loaded; aborting renderer boot.');
    return;
  }

  const audio = new window.CatAudio();
  const engine = new window.CatEngine(
    manifest,
    audio,
    (state) => window.desktopCat.notifyState(state),
    (status) => window.desktopCat.notifyStatus && window.desktopCat.notifyStatus(status)
  );

  const displayInfo = await window.desktopCat.getDisplayInfo();
  engine.applyDisplayInfo(displayInfo);

  let lastDrawBox = { x: 0, y: 0, w: 0, h: 0, drawInfo: null };
  let isMouseOverCat = false;
  let lastHitCache = { px: -9999, py: -9999, key: '', frame: -1, x: 0, y: 0, w: 0, h: 0, facing: 1, hit: false };
  let bowlCache = null;
  let yarnCache = null;
  let cursor = { x: -9999, y: -9999 };
  let cursorVelX = 0;
  let cursorVelY = 0;
  let lastCursorSample = { x: -9999, y: -9999, t: 0 };
  let lastIgnoreSent = true;
  let lastFrameTime = performance.now();
  let pointerDownPos = null;
  let pendingPokeTimer = null;
  let pendingCatGrab = null;
  let foodBowlDragging = false;

  function recordCursorSample(x, y, now = performance.now()) {
    if (lastCursorSample.x === -9999) {
      lastCursorSample = { x, y, t: now };
      cursor.x = x;
      cursor.y = y;
      return;
    }
    const elapsed = (now - lastCursorSample.t) / 1000;
    const dx = x - lastCursorSample.x;
    const dy = y - lastCursorSample.y;
    if ((dx !== 0 || dy !== 0) && elapsed >= 0.004) {
      const alpha = Math.min(0.7, elapsed * 14);
      cursorVelX = cursorVelX * (1 - alpha) + (dx / elapsed) * alpha;
      cursorVelY = cursorVelY * (1 - alpha) + (dy / elapsed) * alpha;
      lastCursorSample = { x, y, t: now };
    }
    cursor.x = x;
    cursor.y = y;
  }

  function decayCursorVelocity(now = performance.now()) {
    if (lastCursorSample.t === 0) return;
    const stale = (now - lastCursorSample.t) / 1000;
    if (stale > 0.065) {
      const damp = Math.pow(0.12, Math.min(1, stale));
      cursorVelX *= damp;
      cursorVelY *= damp;
      if (Math.hypot(cursorVelX, cursorVelY) < 12) {
        cursorVelX = 0;
        cursorVelY = 0;
      }
    }
  }

  function cancelPendingPoke() {
    if (pendingPokeTimer) {
      clearTimeout(pendingPokeTimer);
      pendingPokeTimer = null;
    }
  }

  function setIgnoreMouse(ignore) {
    if (ignore === lastIgnoreSent) return;
    lastIgnoreSent = ignore;
    window.desktopCat.setIgnoreMouseEvents(ignore);
  }

  function hitTestYarnBall(px, py) {
    const b = engine.yarnBall;
    if (!b) return false;
    return Math.hypot(px - b.x, py - b.y) <= b.r + 6;
  }

  function hitTestYarnRopeNode(px, py) {
    const b = engine.yarnBall;
    if (!b || !b.rope || !Array.isArray(b.rope.nodes)) return -1;
    let bestIdx = -1;
    let bestDist = 18;
    for (let i = 3; i < b.rope.nodes.length; i++) {
      const n = b.rope.nodes[i];
      const d = Math.hypot(px - n.x, py - n.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function hitTestFoodBowl(px, py) {
    const f = engine.foodBowl;
    if (!f) return false;
    const sc = engine.config.scale;
    const hw = 44 * sc;
    const h = 38 * sc;
    return px >= f.x - hw && px <= f.x + hw && py >= f.y - h - 12 * sc && py <= f.y + 8 * sc;
  }

  function hitTestCat(px, py) {
    const b = lastDrawBox;
    if (!b.drawInfo || b.w <= 0 || b.h <= 0) return false;
    if (px < b.x || px > b.x + b.w || py < b.y || py > b.y + b.h) return false;
    const { key, meta, frame, facing } = b.drawInfo;
    const c = lastHitCache;
    if (
      c.px === px && c.py === py &&
      c.key === key && c.frame === frame &&
      c.x === b.x && c.y === b.y &&
      c.w === b.w && c.h === b.h &&
      c.facing === facing
    ) {
      return c.hit;
    }
    const mask = hitMasks[key];
    let hit = true;
    if (mask) {
      const sx = ((px - b.x) / b.w) * meta.cellWidth;
      const sy = ((py - b.y) / b.h) * meta.cellHeight;
      const localX = facing < 0 ? (meta.cellWidth - sx) : sx;
      const fullX = frame * meta.cellWidth + Math.max(0, Math.min(meta.cellWidth - 1, Math.floor(localX)));
      const fullY = Math.max(0, Math.min(meta.cellHeight - 1, Math.floor(sy)));
      const mx = Math.max(0, Math.min(mask.w - 1, fullX >> 2));
      const my = Math.max(0, Math.min(mask.h - 1, fullY >> 2));
      const idx = my * mask.w + mx;
      hit = (mask.bits[idx >> 3] & (1 << (idx & 7))) !== 0;
    }
    lastHitCache = { px, py, key, frame, x: b.x, y: b.y, w: b.w, h: b.h, facing, hit };
    return hit;
  }

  function updateCursorInteraction(dt) {
    decayCursorVelocity(performance.now());
    const f = engine.foodBowl;
    if (f && f.dragging) {
      f.vx = cursorVelX * 0.72;
      f.vy = cursorVelY * 0.55;
      f.x = cursor.x + f.dragOffX;
      f.y = cursor.y + f.dragOffY;
      setIgnoreMouse(false);
      canvas.style.cursor = 'grabbing';
      return;
    }
    const b = engine.yarnBall;
    if (b && b.ropeDraggingIdx > 0) {
      b.ropeGrabX = cursor.x;
      b.ropeGrabY = cursor.y;
      setIgnoreMouse(false);
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (b && b.dragging) {
      b.vx = cursorVelX * 0.85;
      b.vy = cursorVelY * 0.85;
      b.lastX = cursor.x;
      b.lastY = cursor.y;
      b.x = cursor.x + b.dragOffX;
      b.y = cursor.y + b.dragOffY;
      setIgnoreMouse(false);
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (engine.dragging) {
      engine.updateDrag(cursor.x, cursor.y, dt, cursorVelX, cursorVelY);
      setIgnoreMouse(false);
      canvas.style.cursor = 'grabbing';
      return;
    }
    const overBall = hitTestYarnBall(cursor.x, cursor.y);
    const overRope = !overBall && hitTestYarnRopeNode(cursor.x, cursor.y) > 0;
    const overBowl = !overBall && !overRope && hitTestFoodBowl(cursor.x, cursor.y);
    const overCat = hitTestCat(cursor.x, cursor.y);
    isMouseOverCat = overCat;
    setIgnoreMouse(!(overCat || overBall || overRope || overBowl || pointerDownPos !== null));
    canvas.style.cursor = (overBall || overRope || overBowl)
      ? 'grab'
      : (overCat ? (engine.state === 'swat' ? 'not-allowed' : 'grab') : 'default');
    engine.onPointerHoverMotion(cursor.x, cursor.y, overCat, dt);

    // Feed live 2.5D head look-at + squishy plush fur/skin petting ripples!
    const sb = engine.softBody;
    const sbMod = engine.mods && engine.mods.softBody;
    if (sb && sbMod) {
      const sc = engine.config.scale;
      const headScreenX = engine.x + (engine.visualFacing >= 0 ? 35 : -35) * sc;
      const headScreenY = engine.y - 118 * sc;
      const dxH = cursor.x - headScreenX;
      const dyH = cursor.y - headScreenY;
      const dH = Math.hypot(dxH, dyH);
      // Real cats close their eyes / lean into a hand petting their nose instead of crossing eyes at it!
      const nearFaceFade = Math.max(0, Math.min(1, (dH - 70 * sc) / (60 * sc)));
      const lookWeight = (cursor.x > -9000 && dH < 520 ? (1.0 - dH / 520) : 0) * nearFaceFade;
      const localFlip = engine.visualFacing >= 0 ? 1 : -1;
      sb.targetHeadYaw = Math.max(-1, Math.min(1, (dxH / 180) * localFlip)) * lookWeight * 0.72;
      sb.targetHeadPitch = Math.max(-1, Math.min(1, dyH / 180)) * lookWeight * 0.62;

      // Soft velvet brush highlight while hovering/petting (zero jerky pixel-pushing tremor on sit/pet!)
      if (overCat && lastDrawBox && lastDrawBox.w > 0 && lastDrawBox.h > 0) {
        const cSpeed = Math.hypot(cursorVelX, cursorVelY);
        if (cSpeed > 32) {
          const rawU = (cursor.x - lastDrawBox.x) / lastDrawBox.w;
          const u = (lastDrawBox.drawInfo && lastDrawBox.drawInfo.facing < 0) ? (1 - rawU) : rawU;
          const v = (cursor.y - lastDrawBox.y) / lastDrawBox.h;
          const allowPush = !['sit', 'pet', 'idle', 'loaf', 'sleep_curled', 'belly', 'groom', 'yawn', 'swat'].includes(engine.state);
          const pushX = allowPush ? Math.max(-3.5, Math.min(3.5, (cursorVelX / Math.max(80, cSpeed)) * 3.0 * localFlip)) : 0;
          const pushY = allowPush ? Math.max(-2.5, Math.min(2.5, (cursorVelY / Math.max(80, cSpeed)) * 2.2)) : 0;
          if (v > 0.36) {
            sbMod.addFurRipple(sb, u, v, pushX, pushY, Math.min(0.45, cSpeed / 520));
          }
          if (!['pet', 'sit', 'groom', 'yawn'].includes(engine.state) && cSpeed > 380 && Math.abs(sb.earL) < 0.06 && Math.abs(sb.earR) < 0.06) {
            sbMod.triggerEarFlick(sb, rawU < 0.5 ? -1 : 1, 0.38);
          }
          needsRedraw = true;
        }
      }
    }
  }

  window.desktopCat.onCursorMove((pt) => {
    recordCursorSample(pt.x, pt.y);
    if (engine.laserMode || engine.dragging || (engine.yarnBall && engine.yarnBall.dragging)) needsRedraw = true;
    wakeLoop();
  });
  window.desktopCat.onDisplayChanged((info) => { resizeCanvas(); engine.applyDisplayInfo(info); wakeLoop(); });
  if (window.desktopCat.onWindowLedges) window.desktopCat.onWindowLedges((ledges) => {
    engine.setWindowLedges(ledges);
    if (engine.falling || engine.perchWindowId || engine.yarnBall) { needsRedraw = true; wakeLoop(); }
  });
  if (window.desktopCat.onUiTargets) window.desktopCat.onUiTargets((targets) => {
    engine.setUiTargets(targets);
  });
  if (window.desktopCat.onAiAppStatus) window.desktopCat.onAiAppStatus((status) => engine.setAiAppStatus(status));

  window.desktopCat.onCommand(({ type, value }) => {
    if (type === 'setState') engine.setState(value, { manual: true, bypassGuard: true });
    else if (type === 'setConfig') engine.applyConfig(value);
    else if (type === 'center') engine.centerOnScreen();
    else if (type === 'zoomies') engine.triggerZoomies();
    else if (type === 'jumpWindow') engine.jumpToWindow(true);
    else if (type === 'peekClose') engine.triggerPeekClose(true);
    else if (type === 'vibePlea') engine.triggerVibePlea(true);
    else if (type === 'feed') engine.dropFoodBowl();
    else if (type === 'toggleLaser') engine.toggleLaser();
    else if (type === 'toggleBall') engine.toggleYarnBall();
    else if (type === 'stopToys') engine.stopAllToys();
    needsRedraw = true;
    wakeLoop();
  });

  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    recordCursorSample(e.clientX, e.clientY);
    if (hitTestYarnBall(e.clientX, e.clientY)) {
      cancelPendingPoke();
      const b = engine.yarnBall;
      b.dragging = true;
      b.ropeDraggingIdx = -1;
      b.dragOffX = b.x - e.clientX;
      b.dragOffY = b.y - e.clientY;
      b.lastX = e.clientX;
      b.lastY = e.clientY;
      cursorVelX = 0;
      cursorVelY = 0;
      needsRedraw = true;
      wakeLoop();
      return;
    }
    const ropeIdx = hitTestYarnRopeNode(e.clientX, e.clientY);
    if (ropeIdx > 0 && engine.yarnBall) {
      cancelPendingPoke();
      engine.yarnBall.ropeDraggingIdx = ropeIdx;
      engine.yarnBall.ropeGrabX = e.clientX;
      engine.yarnBall.ropeGrabY = e.clientY;
      cursorVelX = 0;
      cursorVelY = 0;
      needsRedraw = true;
      wakeLoop();
      return;
    }
    if (hitTestFoodBowl(e.clientX, e.clientY)) {
      cancelPendingPoke();
      const f = engine.foodBowl;
      f.dragging = true;
      f.falling = true;
      f.winId = null;
      f.dragOffX = f.x - e.clientX;
      f.dragOffY = f.y - e.clientY;
      foodBowlDragging = true;
      cursorVelX = 0;
      cursorVelY = 0;
      needsRedraw = true;
      wakeLoop();
      return;
    }
    if (hitTestCat(e.clientX, e.clientY)) {
      if (e.detail >= 2) cancelPendingPoke();
      if (lastDrawBox && lastDrawBox.w > 0 && lastDrawBox.h > 0) {
        const rawU = (e.clientX - lastDrawBox.x) / lastDrawBox.w;
        const normU = (lastDrawBox.drawInfo && lastDrawBox.drawInfo.facing < 0) ? (1 - rawU) : rawU;
        const normV = (e.clientY - lastDrawBox.y) / lastDrawBox.h;
        pendingCatGrab = { normU, normV };
      } else {
        pendingCatGrab = null;
      }
      pointerDownPos = { x: e.clientX, y: e.clientY, t: performance.now(), detail: e.detail };
      wakeLoop();
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (engine.dragging || foodBowlDragging || (engine.yarnBall && (engine.yarnBall.dragging || engine.yarnBall.ropeDraggingIdx > 0)) || pointerDownPos) {
      recordCursorSample(e.clientX, e.clientY);
      needsRedraw = true;
    }
    if (pointerDownPos && !engine.dragging && Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 8) {
      cancelPendingPoke();
      engine.startDrag(e.clientX, e.clientY, pendingCatGrab);
      pendingCatGrab = null;
      canvas.style.cursor = 'grabbing';
      needsRedraw = true;
      wakeLoop();
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    if (engine.foodBowl && engine.foodBowl.dragging) {
      decayCursorVelocity(performance.now());
      const f = engine.foodBowl;
      const sc = engine.config.scale;
      f.vx = Math.max(-950 * sc, Math.min(950 * sc, cursorVelX * 0.72));
      f.vy = Math.max(-680 * sc, Math.min(720 * sc, cursorVelY * 0.55));
      f.dragging = false;
      f.falling = true;
      foodBowlDragging = false;
      pointerDownPos = null;
      needsRedraw = true;
      wakeLoop();
      return;
    }
    if (engine.yarnBall && engine.yarnBall.ropeDraggingIdx > 0) {
      engine.yarnBall.ropeDraggingIdx = -1;
      pointerDownPos = null;
      needsRedraw = true;
      wakeLoop();
      return;
    }
    if (engine.yarnBall && engine.yarnBall.dragging) {
      decayCursorVelocity(performance.now());
      const b = engine.yarnBall;
      const maxSpeed = 1450 * engine.config.scale;
      b.vx = Math.max(-maxSpeed, Math.min(maxSpeed, cursorVelX * 0.85));
      b.vy = Math.max(-maxSpeed, Math.min(maxSpeed, cursorVelY * 0.85));
      b.omega = (b.vx / Math.max(10, b.r)) * 1.15;
      b.dragging = false;
      pointerDownPos = null;
      needsRedraw = true;
      wakeLoop();
      return;
    }
    if (engine.dragging) {
      cancelPendingPoke();
      decayCursorVelocity(performance.now());
      engine.endDrag(cursorVelX, cursorVelY);
      pendingCatGrab = null;
      canvas.style.cursor = isMouseOverCat ? 'grab' : 'default';
      needsRedraw = true;
      wakeLoop();
    } else if (
      pointerDownPos &&
      pointerDownPos.detail === 1 &&
      performance.now() - pointerDownPos.t < 320 &&
      hitTestCat(e.clientX, e.clientY)
    ) {
      const px = e.clientX;
      const py = e.clientY;
      cancelPendingPoke();
      pendingPokeTimer = setTimeout(() => {
        pendingPokeTimer = null;
        engine.onPokeClick(px, py);
        needsRedraw = true;
        wakeLoop();
      }, 230);
    }
    pointerDownPos = null;
  });
  canvas.addEventListener('dblclick', (e) => {
    cancelPendingPoke();
    if (hitTestCat(e.clientX, e.clientY)) {
      engine.onDoubleClick();
      needsRedraw = true;
      wakeLoop();
    }
  });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    cancelPendingPoke();
    if (hitTestCat(e.clientX, e.clientY) || hitTestYarnBall(e.clientX, e.clientY)) window.desktopCat.openContextMenu();
  });

  function drawFrameSolid(img, meta, frameIdx, dx, dy, drawW, drawH, breathAmt, key, mesh, rotAngle, keyFrame) {
    const srcX = frameIdx * meta.cellWidth;
    const kf = Number.isFinite(keyFrame) ? keyFrame : frameIdx;
    const wiggle = (key === 'pounce' && Math.abs(kf - 1) < 0.25) ? engine.wiggleX : 0;
    if (mesh && mesh.active && mesh.strips) {
      const strips = mesh.strips;
      const n = strips.length;
      const cellH = meta.cellHeight;
      const cellW = meta.cellWidth;
      const bleed = Math.abs(rotAngle) > 0.015 ? 0.50 : 0.25;
      for (let i = 0; i < n; i++) {
        const s = strips[i];
        const sy0 = Math.floor(s.v0 * cellH);
        const sy1 = i === n - 1 ? cellH : Math.floor(s.v1 * cellH);
        const sh = Math.max(1, sy1 - sy0);
        const dw = drawW * s.scaleX;
        const ox = dx + s.dx + wiggle - (dw - drawW) * 0.5;
        const y0 = dy + s.dstY0;
        const y1 = dy + s.dstY1;
        const dh = Math.max(0.5, (y1 - y0) + (i < n - 1 ? bleed : 0));
        ctx.drawImage(img, srcX, sy0, cellW, sh, ox, y0, dw, dh);
      }
      return;
    }
    if (engine.dragging) { ctx.drawImage(img, srcX, 0, meta.cellWidth, meta.cellHeight, dx, dy, drawW, drawH); return; }
    const isLow = (key === 'loaf' || key === 'sleep_curled' || key === 'belly');
    const sxBreath = 1.0 + breathAmt * (isLow ? 0.55 : 0.34);
    const syBreath = 1.0 + breathAmt * (isLow ? 1.05 : 0.62);
    ctx.save();
    ctx.translate(wiggle, 0);
    ctx.scale(sxBreath, syBreath);
    ctx.drawImage(img, srcX, 0, meta.cellWidth, meta.cellHeight, dx, dy, drawW, drawH);
    ctx.restore();
  }

  function drawCatSprite(info, breathAmt) {
    const img = images[info.key];
    if (!img) return null;
    const { meta, frame, facing } = info;
    const sc = engine.config.scale;
    const drawW = meta.logicalWidth * sc;
    const drawH = meta.logicalHeight * sc;
    const anchorX = meta.logicalAnchorX * sc;
    const anchorY = meta.logicalAnchorY * sc;
    const flipSign = facing >= 0 ? 1 : -1;
    const turnScaleX = Math.max(0.22, Math.abs(facing)) * flipSign;
    const sbMod = engine.mods && engine.mods.softBody;
    const isHighBend = engine.dragging || engine.state === 'ledge_grab' || engine.falling || Math.abs(engine.softBody ? engine.softBody.lagX : 0) > 6;
    const stripCount = isHighBend
      ? Math.max(48, Math.min(76, Math.round(drawH / 3.2)))
      : Math.max(24, Math.min(44, Math.round(drawH / 6.0)));
    const mesh = sbMod && engine.softBody
      ? sbMod.computeStripTransforms(engine, info.key, breathAmt, drawW, drawH, stripCount)
      : { active: false, strips: null };
    const sxSquash = mesh.active ? 1.0 : (1.0 + engine.squash * 0.62);
    const sySquash = mesh.active ? 1.0 : (1.0 - engine.squash * 0.82);
    const shakeX = engine.shakeTime > 0 ? Math.sin(engine.shakeTime * 115) * engine.shakeAmp : 0;
    const shakeY = engine.shakeTime > 0 ? Math.cos(engine.shakeTime * 135) * (engine.shakeAmp * 0.42) : 0;
    const kf = Number.isFinite(info.keyFrame) ? info.keyFrame : frame;
    const hissPuff = (info.key === 'swat' && kf >= 0.65 && kf <= 1.55) ? 1.032 : 1.0;
    const posX = engine.x + engine.lungeX + shakeX;
    const posY = engine.y + engine.strideBobY + shakeY;
    const rotAngle = engine.dragging
      ? engine.tiltAngle
      : (engine.state === 'ledge_grab' ? 0 : (engine.state === 'pet' ? engine.petLeanAngle : (engine.tiltAngle + engine.bodyPitch)));

    // Pin vertical offset cleanly for ledge-grab (front paws hook the window top edge!)
    const extraLiftY = engine.state === 'ledge_grab'
      ? (anchorY - 0.22 * drawH)
      : -drawH * engine.petLiftBias * 0.25;

    // Prefer hardware-accelerated seamless WebGL2 2.5D deformable mesh (zero strip seams + live tail/ears/crossfade!)
    if (webglMesh) {
      const drawn = webglMesh.drawCat({
        key: info.key,
        meta,
        frame,
        frameFloat: info.frameFloat,
        facing,
        posX,
        posY,
        shadowGroundY: engine.y,
        anchorX,
        anchorY,
        extraLiftY,
        drawW,
        drawH,
        rotAngle,
        turnScaleX,
        squashX: (mesh.active ? 1.0 : sxSquash) * hissPuff,
        squashY: (mesh.active ? 1.0 : sySquash) * hissPuff,
        breathAmt,
        engine,
        simDt: lastSimDt,
        wiggleX: (info.key === 'pounce' && Math.abs(kf - 1) < 0.25) ? engine.wiggleX : 0,
      });
      if (drawn) {
        const left = flipSign > 0 ? posX - anchorX : posX - (drawW - anchorX);
        return { x: left, y: posY - anchorY + extraLiftY, w: drawW, h: drawH, drawInfo: info };
      }
    }

    ctx.save();
    ctx.globalAlpha = 1.0;
    ctx.translate(posX, posY);
    if (Math.abs(rotAngle) > 0.001) {
      const grabV = engine.softBody ? engine.softBody.grabV : 0.28;
      const pivotY = engine.dragging
        ? (-anchorY + grabV * drawH)
        : (engine.falling ? -drawH * 0.46 : (engine.state === 'pet' ? 0 : -drawH * 0.20));
      ctx.translate(0, pivotY); ctx.rotate(rotAngle); ctx.translate(0, -pivotY);
    }
    ctx.scale(turnScaleX * sxSquash * hissPuff, sySquash * hissPuff);
    drawFrameSolid(img, meta, frame, -anchorX, -anchorY + extraLiftY, drawW, drawH, breathAmt, info.key, mesh, rotAngle, kf);
    ctx.restore();

    const left = flipSign > 0 ? posX - anchorX : posX - (drawW - anchorX);
    return { x: left, y: posY - anchorY + extraLiftY, w: drawW, h: drawH, drawInfo: info };
  }

  function drawContactShadow(info) {
    const sc = engine.config.scale;
    const sw = engine.curShadowW;
    if (!sw || sw <= 1 || engine.dragging || engine.state === 'jump') return;
    const surfTop = engine.y;
    const kf = Number.isFinite(info.keyFrame) ? info.keyFrame : info.frame;
    const airFactor = Math.max(0.18, 1.0 - Math.max(0, -engine.strideBobY * 1.4) / 230)
      * (info.key === 'run' && kf >= 1.5 && kf <= 2.65 ? 0.48 : 1.0)
      * (info.key === 'pounce' && kf >= 2.25 && kf <= 3.75 ? 0.38 : 1.0);
    const rx = sw * sc * 0.56 * (0.78 + 0.22 * airFactor);
    const ry = Math.max(5, 8.8 * sc * airFactor);
    if (webglMesh) {
      // Soft ambient contact AO directly beneath paws (layered with projected real-silhouette shadow!)
      webglMesh.drawShadow(engine.x + engine.lungeX * 0.4, surfTop - 2, rx, ry, 0.24 * airFactor);
      return;
    }
    ctx.save();
    ctx.translate(engine.x + engine.lungeX * 0.4, surfTop - 2);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0.08, 0, 0, 1.0);
    grad.addColorStop(0.0, `rgba(10, 14, 22, ${0.34 * airFactor})`);
    grad.addColorStop(0.55, `rgba(10, 14, 22, ${0.15 * airFactor})`);
    grad.addColorStop(1.0, 'rgba(10, 14, 22, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, 1.0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function getFoodBowlCache(sc) {
    const scKey = Math.round(sc * 100);
    if (bowlCache && bowlCache.scKey === scKey && bowlCache.dpr === dpr) return bowlCache;
    const w = 84 * sc;
    const h = 33 * sc;
    const rimY = -h * 0.78;
    const rimRx = w * 0.48;
    const rimRy = 8.5 * sc;
    const padX = Math.ceil(w * 0.62);
    const padTop = Math.ceil(h * 1.15);
    const padBot = Math.ceil(14 * sc);
    const cw = padX * 2;
    const ch = padTop + padBot;
    const off = document.createElement('canvas');
    off.width = Math.ceil(cw * dpr);
    off.height = Math.ceil(ch * dpr);
    const oc = off.getContext('2d');
    oc.setTransform(dpr, 0, 0, dpr, 0, 0);
    oc.translate(padX, padTop);

    // Soft grounded contact shadow
    oc.fillStyle = 'rgba(8, 12, 20, 0.34)';
    oc.beginPath(); oc.ellipse(0, 1.5, w * 0.54, 6.2 * sc, 0, 0, Math.PI * 2); oc.fill();

    // Bowl exterior body (warm matte cream ceramic)
    oc.beginPath();
    oc.moveTo(-rimRx, rimY);
    oc.bezierCurveTo(-w * 0.52, -h * 0.14, -w * 0.40, 2, 0, 2);
    oc.bezierCurveTo(w * 0.40, 2, w * 0.52, -h * 0.14, rimRx, rimY);
    oc.closePath();
    const bGrad = oc.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
    bGrad.addColorStop(0, '#C2BAB0');
    bGrad.addColorStop(0.24, '#FAF5EC');
    bGrad.addColorStop(0.62, '#EFE9DE');
    bGrad.addColorStop(0.86, '#D4CCC0');
    bGrad.addColorStop(1, '#A9A094');
    oc.fillStyle = bGrad;
    oc.fill();

    // Subtle dusty-gold decorative band
    oc.strokeStyle = 'rgba(192, 152, 92, 0.62)';
    oc.lineWidth = 2.0 * sc;
    oc.beginPath();
    oc.moveTo(-w * 0.45, -h * 0.36);
    oc.quadraticCurveTo(0, -h * 0.20, w * 0.45, -h * 0.36);
    oc.stroke();

    // Small embossed paw print centered on front of bowl
    oc.fillStyle = 'rgba(168, 134, 88, 0.55)';
    const py0 = -h * 0.18;
    oc.beginPath(); oc.ellipse(0, py0, 4.2 * sc, 3.0 * sc, 0, 0, Math.PI * 2); oc.fill();
    for (const [ox, oy] of [[-4.8, -3.5], [-1.7, -5.2], [1.7, -5.2], [4.8, -3.5]]) {
      oc.beginPath(); oc.ellipse(ox * sc, py0 + oy * sc, 1.55 * sc, 1.9 * sc, 0, 0, Math.PI * 2); oc.fill();
    }

    // Dark recessed interior base
    oc.beginPath();
    oc.ellipse(0, rimY, rimRx, rimRy, 0, 0, Math.PI * 2);
    const inGrad = oc.createLinearGradient(0, rimY - rimRy, 0, rimY + rimRy);
    inGrad.addColorStop(0, '#2A211C');
    inGrad.addColorStop(1, '#473830');
    oc.fillStyle = inGrad;
    oc.fill();

    // Back ceramic rim arc
    oc.lineWidth = 2.8 * sc;
    oc.strokeStyle = '#E8E1D5';
    oc.beginPath();
    oc.ellipse(0, rimY, rimRx, rimRy, 0, Math.PI, 0, false);
    oc.stroke();

    bowlCache = { scKey, dpr, canvas: off, cw, ch, ox: padX, oy: padTop, w, h, rimY, rimRx, rimRy };
    return bowlCache;
  }

  // Photorealistic-shaded cream ceramic food bowl (cached body) + live overflowing kibble mound!
  function drawFoodBowl(dirty) {
    const f = engine.foodBowl;
    if (!f) return;
    const sc = engine.config.scale;
    const bc = getFoodBowlCache(sc);
    const { w, h, rimY, rimRx, rimRy } = bc;
    const sloshX = f.sloshX || 0;
    const tilt = f.tilt || 0;
    ctx.save();
    ctx.translate(f.x, f.y - 1);
    if (Math.abs(tilt) > 0.002) ctx.rotate(tilt);
    ctx.drawImage(bc.canvas, -bc.ox, -bc.oy, bc.cw, bc.ch);

    // Rich overflowing kibble mound drawn ON TOP of interior base (depletes smoothly & sloshes!)
    if (f.fill > 0.02) {
      const moundRx = rimRx * (0.68 + 0.28 * f.fill);
      const moundH = 19 * sc * Math.pow(f.fill, 0.72);
      ctx.save();
      ctx.beginPath();
      ctx.rect(-rimRx - 2, rimY - moundH - 12 * sc, rimRx * 2 + 4, moundH + 12 * sc + rimRy * 0.92);
      ctx.clip();

      const kGrad = ctx.createLinearGradient(0, rimY - moundH, 0, rimY + 6 * sc);
      kGrad.addColorStop(0, '#9B6037');
      kGrad.addColorStop(0.55, '#6C3D1F');
      kGrad.addColorStop(1, '#3D200E');
      ctx.fillStyle = kGrad;
      ctx.beginPath();
      ctx.ellipse(sloshX * 0.45, rimY + rimRy * 0.22, moundRx, moundH, 0, Math.PI, 0, false);
      ctx.ellipse(sloshX * 0.45, rimY + rimRy * 0.22, moundRx, rimRy * 0.72, 0, 0, Math.PI, false);
      ctx.closePath();
      ctx.fill();

      // Tactile roasted kibble pellets with subtle warm highlights
      const pellets = Math.max(4, Math.round(22 * f.fill));
      for (let i = 0; i < pellets; i++) {
        const ang = (i / Math.max(1, pellets - 1)) * Math.PI;
        const row = i % 3;
        const spread = (row === 0 ? 0.80 : row === 1 ? 0.56 : 0.30);
        const px = Math.cos(ang + (row - 1) * 0.14) * moundRx * spread + sloshX * (row === 2 ? 0.85 : 0.45);
        const py = rimY + 1.5 * sc - Math.sin(ang) * moundH * (row === 0 ? 0.36 : row === 1 ? 0.68 : 0.88);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate((i % 7) * 0.45 - 1.0);
        ctx.fillStyle = row === 2 ? '#A6693D' : (i % 2 === 0 ? '#844D28' : '#5B3318');
        ctx.beginPath(); ctx.ellipse(0, 0, 4.9 * sc, 3.1 * sc, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(235, 185, 138, 0.35)';
        ctx.beginPath(); ctx.ellipse(-1.1 * sc, -1.0 * sc, 2.0 * sc, 0.9 * sc, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    // Front ceramic rim lip (overlaps front base of kibble for natural 3D depth)
    ctx.lineWidth = 3.2 * sc;
    ctx.strokeStyle = '#F7F1E7';
    ctx.beginPath();
    ctx.ellipse(0, rimY, rimRx, rimRy, 0, 0.04, Math.PI - 0.04, false);
    ctx.stroke();

    ctx.restore();
    expandDirty(dirty, f.x - bc.ox - 6, f.y - 1 - bc.oy - 22 * sc, bc.cw + 12, bc.ch + 26 * sc);
  }

  function getYarnSphereCache(r) {
    const rKey = Math.max(8, Math.round(r));
    if (yarnCache && yarnCache.rKey === rKey && yarnCache.dpr === dpr) return yarnCache;
    const pad = 2;
    const size = (rKey + pad) * 2;
    const off = document.createElement('canvas');
    off.width = Math.ceil(size * dpr);
    off.height = Math.ceil(size * dpr);
    const oc = off.getContext('2d');
    oc.setTransform(dpr, 0, 0, dpr, 0, 0);
    oc.translate(rKey + pad, rKey + pad);

    const grad = oc.createRadialGradient(-rKey * 0.34, -rKey * 0.36, rKey * 0.08, 0, 0, rKey);
    grad.addColorStop(0, '#F08378');
    grad.addColorStop(0.46, '#C94847');
    grad.addColorStop(0.84, '#8A282D');
    grad.addColorStop(1, '#58161C');
    oc.fillStyle = grad;
    oc.beginPath(); oc.arc(0, 0, rKey, 0, Math.PI * 2); oc.fill();

    oc.save();
    oc.beginPath(); oc.arc(0, 0, rKey - 0.5, 0, Math.PI * 2); oc.clip();
    const bands = [
      { ang: 0.18, curve: -0.22, col: 'rgba(255, 200, 190, 0.42)', sh: 'rgba(72, 16, 20, 0.48)' },
      { ang: 0.92, curve: 0.25, col: 'rgba(244, 152, 144, 0.45)', sh: 'rgba(76, 18, 22, 0.52)' },
      { ang: 1.72, curve: -0.18, col: 'rgba(255, 206, 196, 0.40)', sh: 'rgba(70, 14, 18, 0.50)' },
      { ang: 2.48, curve: 0.16, col: 'rgba(232, 134, 128, 0.44)', sh: 'rgba(65, 14, 18, 0.50)' },
    ];
    for (const band of bands) {
      oc.save();
      oc.rotate(band.ang);
      for (const offY of [-0.52, -0.18, 0.16, 0.50]) {
        const y0 = offY * rKey;
        const cpY = (offY + band.curve) * rKey;
        oc.strokeStyle = band.sh;
        oc.lineWidth = 3.2;
        oc.beginPath(); oc.moveTo(-rKey * 1.15, y0 + 1.6); oc.quadraticCurveTo(0, cpY + 1.6, rKey * 1.15, y0 + 1.6); oc.stroke();
        oc.strokeStyle = band.col;
        oc.lineWidth = 1.9;
        oc.beginPath(); oc.moveTo(-rKey * 1.15, y0); oc.quadraticCurveTo(0, cpY, rKey * 1.15, y0); oc.stroke();
      }
      oc.restore();
    }
    oc.restore();

    yarnCache = { rKey, dpr, canvas: off, size, half: rKey + pad };
    return yarnCache;
  }

  // Cached coral/burgundy woven yarn ball with non-rotating 3D sheen & trailing wool tail!
  function drawYarnBall(dirty) {
    const b = engine.yarnBall;
    if (!b) return;
    const floorY = typeof b.floorY === 'number' ? b.floorY : (b.y + b.r);
    const heightAbove = Math.max(0, floorY - (b.y + b.r));
    const shFactor = Math.max(0.22, 1.0 - heightAbove / 280);

    // Shadow cast on actual floor below ball
    const shRx = b.r * (0.95 * (0.55 + 0.45 * shFactor));
    const shRy = Math.max(2.5, 5.5 * shFactor);
    ctx.save();
    ctx.fillStyle = `rgba(8, 12, 20, ${0.32 * shFactor})`;
    ctx.beginPath();
    ctx.ellipse(b.x, floorY + 1, shRx, shRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Verlet-integrated physical wool rope draped & colliding across Windows UI edges!
    ctx.save();
    if (b.rope && Array.isArray(b.rope.nodes) && b.rope.nodes.length >= 2) {
      const nodes = b.rope.nodes;
      let rMinX = nodes[0].x, rMaxX = nodes[0].x, rMinY = nodes[0].y, rMaxY = nodes[0].y;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Soft dark contact shadow stroke under rope
      ctx.strokeStyle = 'rgba(20, 8, 12, 0.30)';
      ctx.lineWidth = 4.0;
      ctx.beginPath();
      ctx.moveTo(nodes[0].x, nodes[0].y + 1.5);
      for (let i = 1; i < nodes.length - 1; i++) {
        const mx = (nodes[i].x + nodes[i + 1].x) * 0.5;
        const my = (nodes[i].y + nodes[i + 1].y) * 0.5 + 1.5;
        ctx.quadraticCurveTo(nodes[i].x, nodes[i].y + 1.5, mx, my);
        if (nodes[i].x < rMinX) rMinX = nodes[i].x;
        if (nodes[i].x > rMaxX) rMaxX = nodes[i].x;
        if (nodes[i].y < rMinY) rMinY = nodes[i].y;
        if (nodes[i].y > rMaxY) rMaxY = nodes[i].y;
      }
      const last = nodes[nodes.length - 1];
      if (last.x < rMinX) rMinX = last.x;
      if (last.x > rMaxX) rMaxX = last.x;
      if (last.y < rMinY) rMinY = last.y;
      if (last.y > rMaxY) rMaxY = last.y;
      ctx.lineTo(last.x, last.y + 1.5);
      ctx.stroke();

      // Main woven coral wool strand
      ctx.strokeStyle = '#C94D4C';
      ctx.lineWidth = 2.7;
      ctx.beginPath();
      ctx.moveTo(nodes[0].x, nodes[0].y);
      for (let i = 1; i < nodes.length - 1; i++) {
        const mx = (nodes[i].x + nodes[i + 1].x) * 0.5;
        const my = (nodes[i].y + nodes[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(nodes[i].x, nodes[i].y, mx, my);
      }
      ctx.lineTo(last.x, last.y);
      ctx.stroke();

      // Subtle warm fiber highlight along rope
      ctx.strokeStyle = 'rgba(255, 205, 195, 0.48)';
      ctx.lineWidth = 1.0;
      ctx.stroke();

      expandDirty(dirty, rMinX - 10, rMinY - 10, rMaxX - rMinX + 20, rMaxY - rMinY + 20);
    } else {
      const tailDir = Math.abs(b.vx) > 25 ? (b.vx > 0 ? -1 : 1) : -1;
      const tailLen = Math.min(44, 18 + Math.abs(b.vx) * 0.05);
      const wave = Math.sin(performance.now() * 0.011) * 5;
      ctx.strokeStyle = '#C94D4C';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(b.x + tailDir * b.r * 0.72, b.y + b.r * 0.35);
      ctx.bezierCurveTo(
        b.x + tailDir * (b.r + tailLen * 0.35), b.y + b.r * 0.5 + wave,
        b.x + tailDir * (b.r + tailLen * 0.72), b.y + b.r * 0.1 - wave * 0.8,
        b.x + tailDir * (b.r + tailLen), b.y + b.r * 0.45 + wave * 0.4
      );
      ctx.stroke();
    }
    ctx.restore();

    const yc = getYarnSphereCache(b.r);
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.rot);
    ctx.drawImage(yc.canvas, -yc.half, -yc.half, yc.size, yc.size);
    ctx.restore();

    // Non-rotating spherical lighting vignette & rim sheen
    ctx.save();
    ctx.translate(b.x, b.y);
    const vig = ctx.createRadialGradient(-b.r * 0.28, -b.r * 0.28, b.r * 0.25, 0, 0, b.r * 1.02);
    vig.addColorStop(0, 'rgba(255, 220, 212, 0.16)');
    vig.addColorStop(0.62, 'rgba(0, 0, 0, 0.0)');
    vig.addColorStop(1, 'rgba(34, 6, 10, 0.52)');
    ctx.fillStyle = vig;
    ctx.beginPath(); ctx.arc(0, 0, b.r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 222, 214, 0.28)';
    ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(0, 0, b.r - 0.6, Math.PI * 1.12, Math.PI * 1.72); ctx.stroke();
    ctx.restore();

    const tailSpan = b.r + 54;
    expandDirty(dirty, b.x - tailSpan, b.y - b.r - 14, tailSpan * 2, b.r * 2 + 28);
    expandDirty(dirty, b.x - shRx - 6, floorY - shRy - 4, shRx * 2 + 12, shRy * 2 + 12);
  }

  // Glowing red laser dot + faint persistence trail
  function drawLaser(dirty) {
    if (!engine.laserMode) return;
    for (let i = 1; i < engine.laserTrail.length; i++) {
      const p0 = engine.laserTrail[i - 1];
      const p1 = engine.laserTrail[i];
      const alpha = Math.max(0, 1 - p1.age / 0.28) * 0.55;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 45, 55, ${alpha})`;
      ctx.lineWidth = 3.2 * (1 - p1.age / 0.28);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      ctx.restore();
      const lx = Math.min(p0.x, p1.x) - 6;
      const ly = Math.min(p0.y, p1.y) - 6;
      expandDirty(dirty, lx, ly, Math.abs(p1.x - p0.x) + 12, Math.abs(p1.y - p0.y) + 12);
    }
    if (cursor.x >= 0 && cursor.y >= 0) {
      ctx.save();
      const grad = ctx.createRadialGradient(cursor.x, cursor.y, 1, cursor.x, cursor.y, 17);
      grad.addColorStop(0, 'rgba(255, 235, 235, 1.0)');
      grad.addColorStop(0.25, 'rgba(255, 25, 38, 0.95)');
      grad.addColorStop(0.6, 'rgba(255, 0, 20, 0.35)');
      grad.addColorStop(1, 'rgba(255, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(cursor.x, cursor.y, 17, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      expandDirty(dirty, cursor.x - 22, cursor.y - 22, 44, 44);
    }
  }

  function drawMiniHeart(x, y, size, alpha) {
    ctx.save(); ctx.translate(x, y); ctx.globalAlpha = alpha;
    const s = size * 0.55;
    ctx.beginPath(); ctx.moveTo(0, s * 0.72);
    ctx.bezierCurveTo(-s * 1.4, -s * 0.2, -s * 1.25, -s * 1.35, 0, -s * 0.45);
    ctx.bezierCurveTo(s * 1.25, -s * 1.35, s * 1.4, -s * 0.2, 0, s * 0.72);
    ctx.closePath();
    const grad = ctx.createRadialGradient(-s * 0.25, -s * 0.45, 0.5, 0, 0, s * 1.4);
    grad.addColorStop(0, 'rgba(255, 165, 178, 0.92)');
    grad.addColorStop(1, 'rgba(235, 98, 122, 0.72)');
    ctx.fillStyle = grad; ctx.shadowColor = 'rgba(255, 130, 150, 0.35)'; ctx.shadowBlur = 8; ctx.fill();
    ctx.restore();
  }

  function expandDirty(box, x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    const x1 = x + w;
    const y1 = y + h;
    if (x < box.minX) box.minX = x;
    if (y < box.minY) box.minY = y;
    if (x1 > box.maxX) box.maxX = x1;
    if (y1 > box.maxY) box.maxY = y1;
  }

  function drawParticles(dirty) {
    for (const p of engine.particles) {
      const t = Math.min(1, p.age / p.life);
      if (p.type === 'heart') {
        const fade = t < 0.2 ? t / 0.2 : Math.pow(1 - (t - 0.2) / 0.8, 1.35);
        const pop = t < 0.16 ? 0.65 + (t / 0.16) * 0.45 : 1.0;
        const sz = p.size * pop;
        drawMiniHeart(p.x, p.y, sz, fade * 0.78);
        expandDirty(dirty, p.x - sz - 12, p.y - sz - 12, (sz + 12) * 2, (sz + 12) * 2);
      } else if (p.type === 'dust') {
        const r = p.size * (0.6 + t * 1.2);
        ctx.save(); ctx.globalAlpha = (1 - t) * 0.34; ctx.fillStyle = 'rgba(215, 218, 224, 0.85)';
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        expandDirty(dirty, p.x - r - 3, p.y - r - 3, (r + 3) * 2, (r + 3) * 2);
      } else if (p.type === 'kibble_crumb') {
        const alpha = Math.min(1, (1 - t) * 2.4);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#7A4624';
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 0.72, p.size * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(235, 186, 138, 0.45)';
        ctx.beginPath();
        ctx.ellipse(-p.size * 0.18, -p.size * 0.16, p.size * 0.28, p.size * 0.16, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        const cr = p.size + 4;
        expandDirty(dirty, p.x - cr, p.y - cr, cr * 2, cr * 2);
      } else if (p.type === 'swat_ring') {
        ctx.save(); const alpha = (1 - t) * 0.78;
        ctx.strokeStyle = `rgba(255, 198, 130, ${alpha})`; ctx.shadowColor = `rgba(235, 92, 62, ${alpha * 0.55})`; ctx.shadowBlur = 6;
        ctx.lineWidth = Math.max(1.2, (1 - t) * 3.8); ctx.beginPath(); ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
        const r = p.radius + 14;
        expandDirty(dirty, p.x - r, p.y - r, r * 2, r * 2);
      } else if (p.type === 'swat_slash') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angle); const alpha = (1 - t) * 0.92;
        ctx.lineCap = 'round'; ctx.shadowColor = `rgba(200, 62, 52, ${alpha * 0.5})`; ctx.shadowBlur = 5;
        for (let i = -1; i <= 1; i++) {
          ctx.strokeStyle = i === 0 ? `rgba(255, 250, 240, ${alpha})` : `rgba(255, 196, 148, ${alpha})`;
          ctx.lineWidth = Math.max(1.2, (1 - t) * (i === 0 ? 4.2 : 2.8) * p.scale);
          const offY = i * 11 * p.scale; const halfW = (26 + (1 - Math.abs(i)) * 8) * p.scale * (0.65 + 0.55 * t);
          ctx.beginPath(); ctx.moveTo(-halfW, offY - 8 * p.scale); ctx.quadraticCurveTo(0, offY + 6 * p.scale, halfW, offY + 12 * p.scale); ctx.stroke();
        }
        ctx.restore();
        const sr = 58 * p.scale;
        expandDirty(dirty, p.x - sr, p.y - sr, sr * 2, sr * 2);
      } else if (p.type === 'anger_mark') {
        ctx.save(); const alpha = t < 0.15 ? t / 0.15 : (1 - t) * 0.85;
        const sc = p.scale * (0.85 + Math.sin(p.age * 16) * 0.1);
        ctx.translate(p.x, p.y); ctx.scale(sc, sc); ctx.strokeStyle = `rgba(232, 74, 74, ${alpha * 0.86})`; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
        for (let a = 0; a < 4; a++) {
          ctx.save(); ctx.rotate((a * Math.PI) / 2 + Math.PI / 4); ctx.beginPath(); ctx.moveTo(6, -4); ctx.quadraticCurveTo(4, 0, 13, 0); ctx.stroke(); ctx.restore();
        }
        ctx.restore();
        const ar = 22 * p.scale;
        expandDirty(dirty, p.x - ar, p.y - ar, ar * 2, ar * 2);
      }
    }
  }

  function wrapLines(text, maxWidth) {
    const words = String(text || '').trim().split(/\s+/);
    if (words.length <= 1) return words;
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = `${current} ${words[i]}`;
      if (ctx.measureText(next).width <= maxWidth) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
    return lines;
  }

  function drawSpeechBubble(dirty) {
    const b = engine.speechBubble;
    if (!b) return;
    const t = b.age, dur = b.duration;
    if (t >= dur) return;
    const enter = Math.min(1, t / 0.22);
    const popScale = 0.72 + 0.28 * (1 - Math.pow(1 - enter, 3)) + (enter < 1 ? Math.sin(enter * Math.PI) * 0.06 : 0);
    const alpha = t < 0.16 ? t / 0.16 : (t > dur - 0.45 ? Math.max(0, (dur - t) / 0.45) : 1.0);
    const floatY = Math.sin(t * 2.8) * 3.0;
    const sc = engine.config.scale;
    const fontSize = Math.round(Math.max(13, Math.min(17, 14.5 * Math.pow(sc, 0.45))));
    const padX = 16, padY = 10, radius = 14, tailH = 9;
    const lineHeight = Math.round(fontSize * 1.48);

    const mon = engine._monitorForX(engine.x);
    const monLeft = typeof mon.left === 'number' ? mon.left : 0;
    const monRight = typeof mon.right === 'number' ? mon.right : viewW;
    const monTop = typeof mon.top === 'number' ? mon.top : 0;
    const monBot = typeof mon.taskbarTop === 'number' ? mon.taskbarTop : viewH;
    const maxBubbleTextW = Math.max(140, Math.min(340, (monRight - monLeft) - 64));

    ctx.save();
    ctx.font = `600 ${fontSize}px Vazirmatn, "Segoe UI", Tahoma, sans-serif`;
    ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const lines = wrapLines(b.text, maxBubbleTextW);
    const textW = Math.max(...lines.map((line) => ctx.measureText(line).width));
    const boxW = Math.ceil(textW + padX * 2);
    const boxH = Math.ceil(lines.length * lineHeight + padY * 2 - (lineHeight - fontSize) * 0.35);
    const catTop = lastDrawBox && lastDrawBox.h > 0 ? lastDrawBox.y : engine.y - 208 * sc;
    const headX = engine.x + (engine.state === 'sit' || engine.state === 'loaf' ? -8 * sc : 0);
    const cx = Math.max(monLeft + boxW * 0.5 + 14, Math.min(monRight - boxW * 0.5 - 14, headX));
    const placeBelow = (catTop - boxH - tailH - 14) < monTop + 8;
    const cy = placeBelow ? Math.min(monBot - boxH * 0.5 - 10, engine.y + boxH * 0.5 + tailH + 10) + floatY : (catTop - boxH * 0.5 - tailH - 8) + floatY;
    const tailX = Math.max(cx - boxW * 0.5 + 22, Math.min(cx + boxW * 0.5 - 22, headX));
    const x0 = cx - boxW * 0.5, y0 = cy - boxH * 0.5;

    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy); ctx.scale(popScale, popScale); ctx.translate(-cx, -cy);
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.36)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 5;
    ctx.beginPath();
    ctx.moveTo(x0 + radius, y0); ctx.lineTo(x0 + boxW - radius, y0);
    ctx.quadraticCurveTo(x0 + boxW, y0, x0 + boxW, y0 + radius);
    ctx.lineTo(x0 + boxW, y0 + boxH - radius);
    ctx.quadraticCurveTo(x0 + boxW, y0 + boxH, x0 + boxW - radius, y0 + boxH);
    if (!placeBelow) { ctx.lineTo(tailX + 8, y0 + boxH); ctx.lineTo(tailX, y0 + boxH + tailH); ctx.lineTo(tailX - 8, y0 + boxH); }
    ctx.lineTo(x0 + radius, y0 + boxH);
    ctx.quadraticCurveTo(x0, y0 + boxH, x0, y0 + boxH - radius);
    ctx.lineTo(x0, y0 + radius); ctx.quadraticCurveTo(x0, y0, x0 + radius, y0);
    ctx.closePath();
    const bgGrad = ctx.createLinearGradient(0, y0, 0, y0 + boxH);
    bgGrad.addColorStop(0, 'rgba(28, 32, 44, 0.90)'); bgGrad.addColorStop(1, 'rgba(18, 21, 30, 0.94)');
    ctx.fillStyle = bgGrad; ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(245, 210, 152, 0.42)'; ctx.lineWidth = 1.3; ctx.stroke();
    ctx.fillStyle = '#FDF7EE';
    const firstLineY = cy - ((lines.length - 1) * lineHeight) * 0.5 + 0.5;
    lines.forEach((line, idx) => ctx.fillText(line, cx, firstLineY + idx * lineHeight));
    ctx.restore();
    expandDirty(dirty, x0 - 28, y0 - 24, boxW + 56, boxH + tailH + 56);
  }

  function drawUiHighlight(dirty) {
    const h = engine.uiHighlight;
    if (!h) return;
    const t = h.age / Math.max(0.1, h.duration);
    if (t >= 1) return;
    const fade = t < 0.14 ? t / 0.14 : (t > 0.72 ? (1 - t) / 0.28 : 1.0);
    const pulse = 0.5 + 0.5 * Math.sin(h.age * 10);
    const pad = 3 + pulse * 2.5;
    const x = h.l - pad;
    const y = h.t - pad;
    const w = (h.r - h.l) + pad * 2;
    const hh = (h.b - h.t) + pad * 2;
    const radius = Math.min(8, Math.min(w, hh) * 0.28);
    const isClose = h.kind === 'close';
    const col = isClose ? `rgba(255, 96, 88, ${0.78 * fade})` : `rgba(242, 198, 120, ${0.72 * fade})`;
    const glow = isClose ? `rgba(255, 70, 62, ${0.42 * fade})` : `rgba(242, 198, 120, ${0.32 * fade})`;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 10 + pulse * 4;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, hh, radius);
    ctx.stroke();
    ctx.restore();
    expandDirty(dirty, x - 16, y - 16, w + 32, hh + 32);
  }

  function isIdlePaused() {
    return (
      engine.config.paused &&
      !engine.dragging &&
      !engine.speechBubble &&
      !engine.uiHighlight &&
      engine.particles.length === 0 &&
      !needsRedraw
    );
  }

  function isLowMotionRest() {
    const restingState = ['sleep', 'sleep_curled', 'loaf', 'belly', 'sit', 'idle'].includes(engine.state);
    const sb = engine.softBody;
    const rippleActive = sb && Array.isArray(sb.ripples) && sb.ripples.length > 0;
    const crossfading = webglMesh && webglMesh.isAnimatingCrossfade();
    const rig = sb && sb.rig ? sb.rig : null;
    const rigActive = rig && (
      Math.abs(rig.earLAngle) > 0.015 ||
      Math.abs(rig.earRAngle) > 0.015 ||
      Math.abs(rig.bellyX) > 0.003 ||
      Math.abs(rig.bellyY) > 0.003 ||
      Math.abs(rig.transDip) > 0.006 ||
      Math.abs(rig.transLean) > 0.006
    );
    const softSettled = !sb || (
      Math.abs(sb.lagX) <= 0.4 &&
      Math.abs(sb.stretch) <= 0.002 &&
      Math.abs(sb.upperAngle) <= 0.004 &&
      Math.abs(sb.lowerAngle) <= 0.004 &&
      Math.abs(sb.earL || 0) <= 0.01 &&
      Math.abs(sb.earR || 0) <= 0.01 &&
      !rigActive &&
      !rippleActive &&
      !crossfading &&
      sb.purrAmp <= 0.02
    );
    const bowlSettled = !engine.foodBowl || (
      !engine.foodBowl.falling &&
      !engine.foodBowl.dragging &&
      Math.abs(engine.foodBowl.vx || 0) <= 2 &&
      Math.abs(engine.foodBowl.sloshX || 0) <= 0.3
    );
    return (
      restingState &&
      softSettled &&
      bowlSettled &&
      !engine.dragging &&
      !engine.falling &&
      !engine.laserMode &&
      !engine.yarnBall &&
      !engine.uiHighlight &&
      engine.skidTimer <= 0 &&
      engine.particles.length === 0 &&
      !engine.speechBubble &&
      engine.blinkStep === 0 &&
      engine.glanceTimer <= 0 &&
      engine.squash === 0 &&
      Math.abs(engine.tiltAngle) <= 0.002 &&
      Math.abs(engine.slipVx || 0) <= 2 &&
      !needsRedraw
    );
  }

  function wakeLoop() {
    if (!loopReady) return;
    if (rafId === null) {
      lastFrameTime = performance.now();
      rafId = requestAnimationFrame(frameLoop);
    }
  }

  function frameLoop(now) {
    rafId = null;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    updateCursorInteraction(dt);

    if (isIdlePaused()) {
      // Stop scheduling rAF while paused and visually static (0% idle GPU/CPU!).
      // Wakes immediately on cursor movement, IPC command, resize, or window-ledge drop.
      return;
    }

    if (isLowMotionRest() && now - lastRenderAt < REST_FRAME_MS) {
      rafId = requestAnimationFrame(frameLoop);
      return;
    }

    const simDt = lastRenderAt > 0 ? Math.min(0.05, Math.max(0.001, (now - lastRenderAt) / 1000)) : dt;
    lastSimDt = simDt;
    lastRenderAt = now;
    needsRedraw = false;
    engine.update(simDt);
    if (webglMesh) webglMesh.clear();

    if (forceFullClear) {
      ctx.clearRect(0, 0, viewW, viewH);
      forceFullClear = false;
    } else if (prevDirtyRect) {
      const rx = Math.max(0, Math.floor(prevDirtyRect.minX) - 4);
      const ry = Math.max(0, Math.floor(prevDirtyRect.minY) - 4);
      const rw = Math.min(viewW - rx, Math.ceil(prevDirtyRect.maxX - rx) + 8);
      const rh = Math.min(viewH - ry, Math.ceil(prevDirtyRect.maxY - ry) + 8);
      if (rw > 0 && rh > 0) ctx.clearRect(rx, ry, rw, rh);
    }

    const dirty = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    drawFoodBowl(dirty);
    const drawInfo = engine.getCurrentDrawInfo();
    drawContactShadow(drawInfo);
    if (engine.curShadowW > 1 && !engine.dragging && engine.state !== 'jump') {
      const sc = engine.config.scale;
      const rx = engine.curShadowW * sc * 0.62;
      const ry = Math.max(8, 12 * sc);
      expandDirty(dirty, engine.x + engine.lungeX * 0.4 - rx, engine.y - ry - 4, rx * 2, ry * 2 + 8);
    }

    let breathAmp = 0;
    if (engine.state === 'sleep' || engine.state === 'sleep_curled') breathAmp = 0.022;
    else if (engine.state === 'loaf' || engine.state === 'belly') breathAmp = 0.015;
    else if (engine.state === 'pet') breathAmp = 0.016;
    else if (engine.state === 'sit') breathAmp = 0.010;
    else if (engine.state === 'idle') breathAmp = 0.010;
    const breathAmt = (Math.sin(engine.breathPhase) * 0.5 + 0.5) * breathAmp;

    lastDrawBox = drawCatSprite(drawInfo, breathAmt) || lastDrawBox;
    if (lastDrawBox && lastDrawBox.w > 0) {
      const pad = (engine.dragging || engine.state === 'ledge_grab' ? 148 : 68) * engine.config.scale;
      expandDirty(dirty, lastDrawBox.x - pad, lastDrawBox.y - pad, lastDrawBox.w + pad * 2, lastDrawBox.h + pad * 2);
    }
    drawYarnBall(dirty);
    drawParticles(dirty);
    drawUiHighlight(dirty);
    drawSpeechBubble(dirty);
    drawLaser(dirty);

    prevDirtyRect = dirty.minX < dirty.maxX ? dirty : null;
    if (!isIdlePaused()) {
      rafId = requestAnimationFrame(frameLoop);
    }
  }
  loopReady = true;
  wakeLoop();
})();
