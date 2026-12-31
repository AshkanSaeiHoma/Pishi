// British Shorthair Desktop Cat — HiDPI 60 FPS Renderer v5
// - Zero-shimmer solid opacity sprite rendering with smooth bottom-anchored breathing
// - Realistic 3D-shaded cream ceramic food bowl + depleting kibble mound
// - Realistic 3D-shaded spinning woven coral yarn ball (draggable & throwable!)
// - Glowing red laser pointer dot + persistence trail
// - Frosted dark-glass RTL Persian contextual speech bubble

(async function boot() {
  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d', { alpha: true });

  const hitCanvas = document.createElement('canvas');
  hitCanvas.width = 16;
  hitCanvas.height = 16;
  const hitCtx = hitCanvas.getContext('2d', { willReadFrequently: true });

  let dpr = window.devicePixelRatio || 1;
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;

  function resizeCanvas() {
    dpr = window.devicePixelRatio || 1;
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  const manifestRes = await fetch('../assets/sprites/manifest.json');
  const manifest = await manifestRes.json();

  const images = {};
  await Promise.all(
    Object.entries(manifest.animations).map(([key, meta]) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => { images[key] = img; resolve(); };
      img.onerror = reject;
      img.src = meta.file;
    }))
  );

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
  let cursor = { x: -9999, y: -9999 };
  let lastIgnoreSent = true;
  let lastFrameTime = performance.now();
  let pointerDownPos = null;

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

  function hitTestCat(px, py) {
    const b = lastDrawBox;
    if (!b.drawInfo || b.w <= 0 || b.h <= 0) return false;
    if (px < b.x || px > b.x + b.w || py < b.y || py > b.y + b.h) return false;
    const img = images[b.drawInfo.key];
    if (!img) return false;
    const { meta, frame, facing } = b.drawInfo;
    const sx = ((px - b.x) / b.w) * meta.cellWidth;
    const sy = ((py - b.y) / b.h) * meta.cellHeight;
    const localX = facing < 0 ? (meta.cellWidth - sx) : sx;
    const sampleX = Math.max(0, Math.min(meta.cellWidth - 1, Math.floor(localX)));
    const sampleY = Math.max(0, Math.min(meta.cellHeight - 1, Math.floor(sy)));
    hitCtx.clearRect(0, 0, 1, 1);
    hitCtx.drawImage(img, frame * meta.cellWidth + sampleX, sampleY, 1, 1, 0, 0, 1, 1);
    return hitCtx.getImageData(0, 0, 1, 1).data[3] > 36;
  }

  function updateCursorInteraction(dt) {
    const b = engine.yarnBall;
    if (b && b.dragging) {
      b.vx = (cursor.x - b.lastX) / Math.max(0.008, dt) * 0.72;
      b.vy = (cursor.y - b.lastY) / Math.max(0.008, dt) * 0.72;
      b.lastX = cursor.x; b.lastY = cursor.y;
      b.x = cursor.x + b.dragOffX; b.y = cursor.y + b.dragOffY;
      setIgnoreMouse(false);
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (engine.dragging) {
      engine.updateDrag(cursor.x, cursor.y, dt);
      setIgnoreMouse(false);
      canvas.style.cursor = 'grabbing';
      return;
    }
    const overBall = hitTestYarnBall(cursor.x, cursor.y);
    const overCat = hitTestCat(cursor.x, cursor.y);
    isMouseOverCat = overCat;
    setIgnoreMouse(!(overCat || overBall));
    canvas.style.cursor = overBall ? 'grab' : (overCat ? (engine.state === 'swat' ? 'not-allowed' : 'grab') : 'default');
    engine.onPointerHoverMotion(cursor.x, cursor.y, overCat, dt);
  }

  window.desktopCat.onCursorMove((pt) => { cursor.x = pt.x; cursor.y = pt.y; });
  window.desktopCat.onDisplayChanged((info) => { resizeCanvas(); engine.applyDisplayInfo(info); });
  if (window.desktopCat.onWindowLedges) window.desktopCat.onWindowLedges((ledges) => engine.setWindowLedges(ledges));
  if (window.desktopCat.onAiAppStatus) window.desktopCat.onAiAppStatus((status) => engine.setAiAppStatus(status));

  window.desktopCat.onCommand(({ type, value }) => {
    if (type === 'setState') engine.setState(value, { manual: true, bypassGuard: true });
    else if (type === 'setConfig') engine.applyConfig(value);
    else if (type === 'center') engine.centerOnScreen();
    else if (type === 'zoomies') engine.triggerZoomies();
    else if (type === 'jumpWindow') engine.jumpToWindow(true);
    else if (type === 'vibePlea') engine.triggerVibePlea(true);
    else if (type === 'feed') engine.dropFoodBowl();
    else if (type === 'toggleLaser') engine.toggleLaser();
    else if (type === 'toggleBall') engine.toggleYarnBall();
    else if (type === 'stopToys') engine.stopAllToys();
  });

  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (hitTestYarnBall(e.clientX, e.clientY)) {
      const b = engine.yarnBall;
      b.dragging = true; b.dragOffX = b.x - e.clientX; b.dragOffY = b.y - e.clientY;
      b.lastX = e.clientX; b.lastY = e.clientY;
      return;
    }
    if (hitTestCat(e.clientX, e.clientY)) {
      pointerDownPos = { x: e.clientX, y: e.clientY, t: performance.now() };
      cursor.x = e.clientX; cursor.y = e.clientY;
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (pointerDownPos && !engine.dragging && Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 8) {
      engine.startDrag(e.clientX, e.clientY);
      canvas.style.cursor = 'grabbing';
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    if (engine.yarnBall && engine.yarnBall.dragging) { engine.yarnBall.dragging = false; return; }
    if (engine.dragging) { engine.endDrag(); canvas.style.cursor = isMouseOverCat ? 'grab' : 'default'; }
    else if (pointerDownPos && performance.now() - pointerDownPos.t < 320 && hitTestCat(e.clientX, e.clientY)) {
      engine.onPokeClick(e.clientX, e.clientY);
    }
    pointerDownPos = null;
  });
  canvas.addEventListener('dblclick', (e) => { if (hitTestCat(e.clientX, e.clientY)) engine.onDoubleClick(); });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (hitTestCat(e.clientX, e.clientY) || hitTestYarnBall(e.clientX, e.clientY)) window.desktopCat.openContextMenu();
  });

  function drawFrameSolid(img, meta, frameIdx, dx, dy, drawW, drawH, breathAmt, key) {
    const srcX = frameIdx * meta.cellWidth;
    if (engine.dragging) { ctx.drawImage(img, srcX, 0, meta.cellWidth, meta.cellHeight, dx, dy, drawW, drawH); return; }
    const isLow = (key === 'loaf' || key === 'sleep_curled' || key === 'belly');
    const sxBreath = 1.0 + breathAmt * (isLow ? 0.55 : 0.34);
    const syBreath = 1.0 + breathAmt * (isLow ? 1.05 : 0.62);
    const wiggle = (key === 'pounce' && frameIdx === 1) ? engine.wiggleX : 0;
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
    const sxSquash = 1.0 + engine.squash * 0.62;
    const sySquash = 1.0 - engine.squash * 0.82;
    const shakeX = engine.shakeTime > 0 ? Math.sin(engine.shakeTime * 115) * engine.shakeAmp : 0;
    const shakeY = engine.shakeTime > 0 ? Math.cos(engine.shakeTime * 135) * (engine.shakeAmp * 0.42) : 0;
    const hissPuff = (info.key === 'swat' && info.frame === 1) ? 1.032 : 1.0;
    const posX = engine.x + engine.lungeX + shakeX;
    const posY = engine.y + engine.strideBobY + shakeY;

    ctx.save();
    ctx.globalAlpha = 1.0;
    ctx.translate(posX, posY);
    const rotAngle = engine.dragging ? engine.tiltAngle : (engine.state === 'pet' ? engine.petLeanAngle : (engine.tiltAngle + engine.bodyPitch));
    if (Math.abs(rotAngle) > 0.001) {
      const pivotY = engine.dragging ? -drawH * 0.62 : -drawH * 0.24;
      ctx.translate(0, pivotY); ctx.rotate(rotAngle); ctx.translate(0, -pivotY);
    }
    ctx.scale(turnScaleX * sxSquash * hissPuff, sySquash * hissPuff);
    drawFrameSolid(img, meta, frame, -anchorX, -anchorY - drawH * engine.petLiftBias * 0.25, drawW, drawH, breathAmt, info.key);
    ctx.restore();

    const left = flipSign > 0 ? posX - anchorX : posX - (drawW - anchorX);
    return { x: left, y: posY - anchorY, w: drawW, h: drawH, drawInfo: info };
  }

  function drawContactShadow(info) {
    const sc = engine.config.scale;
    const sw = engine.curShadowW;
    if (!sw || sw <= 1 || engine.dragging || engine.state === 'jump') return;
    const surfTop = engine.y;
    const airFactor = Math.max(0.18, 1.0 - Math.max(0, -engine.strideBobY * 1.4) / 230)
      * (info.key === 'run' && info.frame === 2 ? 0.48 : 1.0)
      * (info.key === 'pounce' && info.frame === 3 ? 0.38 : 1.0);
    const rx = sw * sc * 0.56 * (0.78 + 0.22 * airFactor);
    const ry = Math.max(5, 8.8 * sc * airFactor);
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

  // Photorealistic-shaded cream ceramic food bowl + live overflowing kibble mound!
  function drawFoodBowl() {
    const f = engine.foodBowl;
    if (!f) return;
    const sc = engine.config.scale;
    const w = 84 * sc;
    const h = 33 * sc;
    const rimY = -h * 0.78;
    const rimRx = w * 0.48;
    const rimRy = 8.5 * sc;
    ctx.save();
    ctx.translate(f.x, f.y - 1);

    // Soft grounded contact shadow
    ctx.fillStyle = 'rgba(8, 12, 20, 0.34)';
    ctx.beginPath(); ctx.ellipse(0, 1.5, w * 0.54, 6.2 * sc, 0, 0, Math.PI * 2); ctx.fill();

    // Bowl exterior body (warm matte cream ceramic)
    ctx.beginPath();
    ctx.moveTo(-rimRx, rimY);
    ctx.bezierCurveTo(-w * 0.52, -h * 0.14, -w * 0.40, 2, 0, 2);
    ctx.bezierCurveTo(w * 0.40, 2, w * 0.52, -h * 0.14, rimRx, rimY);
    ctx.closePath();
    const bGrad = ctx.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
    bGrad.addColorStop(0, '#C2BAB0');
    bGrad.addColorStop(0.24, '#FAF5EC');
    bGrad.addColorStop(0.62, '#EFE9DE');
    bGrad.addColorStop(0.86, '#D4CCC0');
    bGrad.addColorStop(1, '#A9A094');
    ctx.fillStyle = bGrad;
    ctx.fill();

    // Subtle dusty-gold decorative band
    ctx.strokeStyle = 'rgba(192, 152, 92, 0.62)';
    ctx.lineWidth = 2.0 * sc;
    ctx.beginPath();
    ctx.moveTo(-w * 0.45, -h * 0.36);
    ctx.quadraticCurveTo(0, -h * 0.20, w * 0.45, -h * 0.36);
    ctx.stroke();

    // Small embossed paw print centered on front of bowl
    ctx.fillStyle = 'rgba(168, 134, 88, 0.55)';
    const py0 = -h * 0.18;
    ctx.beginPath(); ctx.ellipse(0, py0, 4.2 * sc, 3.0 * sc, 0, 0, Math.PI * 2); ctx.fill();
    for (const [ox, oy] of [[-4.8, -3.5], [-1.7, -5.2], [1.7, -5.2], [4.8, -3.5]]) {
      ctx.beginPath(); ctx.ellipse(ox * sc, py0 + oy * sc, 1.55 * sc, 1.9 * sc, 0, 0, Math.PI * 2); ctx.fill();
    }

    // Dark recessed interior base
    ctx.beginPath();
    ctx.ellipse(0, rimY, rimRx, rimRy, 0, 0, Math.PI * 2);
    const inGrad = ctx.createLinearGradient(0, rimY - rimRy, 0, rimY + rimRy);
    inGrad.addColorStop(0, '#2A211C');
    inGrad.addColorStop(1, '#473830');
    ctx.fillStyle = inGrad;
    ctx.fill();

    // Back ceramic rim arc
    ctx.lineWidth = 2.8 * sc;
    ctx.strokeStyle = '#E8E1D5';
    ctx.beginPath();
    ctx.ellipse(0, rimY, rimRx, rimRy, 0, Math.PI, 0, false);
    ctx.stroke();

    // Rich overflowing kibble mound drawn ON TOP of interior base (depletes smoothly!)
    if (f.fill > 0.02) {
      const moundRx = rimRx * (0.68 + 0.28 * f.fill);
      const moundH = 19 * sc * Math.pow(f.fill, 0.72);
      ctx.save();
      // Clip bottom cleanly along front bowl rim ellipse
      ctx.beginPath();
      ctx.rect(-rimRx - 2, rimY - moundH - 12 * sc, rimRx * 2 + 4, moundH + 12 * sc + rimRy * 0.92);
      ctx.clip();

      const kGrad = ctx.createLinearGradient(0, rimY - moundH, 0, rimY + 6 * sc);
      kGrad.addColorStop(0, '#9B6037');
      kGrad.addColorStop(0.55, '#6C3D1F');
      kGrad.addColorStop(1, '#3D200E');
      ctx.fillStyle = kGrad;
      ctx.beginPath();
      ctx.ellipse(0, rimY + rimRy * 0.22, moundRx, moundH, 0, Math.PI, 0, false);
      ctx.ellipse(0, rimY + rimRy * 0.22, moundRx, rimRy * 0.72, 0, 0, Math.PI, false);
      ctx.closePath();
      ctx.fill();

      // Tactile roasted kibble pellets with subtle warm highlights
      const pellets = Math.max(4, Math.round(22 * f.fill));
      for (let i = 0; i < pellets; i++) {
        const ang = (i / Math.max(1, pellets - 1)) * Math.PI;
        const row = i % 3;
        const spread = (row === 0 ? 0.80 : row === 1 ? 0.56 : 0.30);
        const px = Math.cos(ang + (row - 1) * 0.14) * moundRx * spread;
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
  }

  // Photorealistic-shaded coral/burgundy woven yarn ball (solid center, floor-anchored shadow, trailing wool tail!)
  function drawYarnBall() {
    const b = engine.yarnBall;
    if (!b) return;
    const floorY = typeof b.floorY === 'number' ? b.floorY : (b.y + b.r);
    const heightAbove = Math.max(0, floorY - (b.y + b.r));
    const shFactor = Math.max(0.22, 1.0 - heightAbove / 280);

    // Shadow cast on actual floor below ball
    ctx.save();
    ctx.fillStyle = `rgba(8, 12, 20, ${0.32 * shFactor})`;
    ctx.beginPath();
    ctx.ellipse(b.x, floorY + 1, b.r * (0.95 * (0.55 + 0.45 * shFactor)), Math.max(2.5, 5.5 * shFactor), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Cute loose trailing yarn thread streaming behind ball velocity
    ctx.save();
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
    ctx.restore();

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.rot);

    // Base sphere shading
    const grad = ctx.createRadialGradient(-b.r * 0.34, -b.r * 0.36, b.r * 0.08, 0, 0, b.r);
    grad.addColorStop(0, '#F08378');
    grad.addColorStop(0.46, '#C94847');
    grad.addColorStop(0.84, '#8A282D');
    grad.addColorStop(1, '#58161C');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, b.r, 0, Math.PI * 2); ctx.fill();

    // Solid criss-crossing wool bundles spanning the FULL diameter (no empty pinhole!)
    ctx.save();
    ctx.beginPath(); ctx.arc(0, 0, b.r - 0.5, 0, Math.PI * 2); ctx.clip();
    const bands = [
      { ang: 0.18, curve: -0.22, col: 'rgba(255, 200, 190, 0.42)', sh: 'rgba(72, 16, 20, 0.48)' },
      { ang: 0.92, curve: 0.25, col: 'rgba(244, 152, 144, 0.45)', sh: 'rgba(76, 18, 22, 0.52)' },
      { ang: 1.72, curve: -0.18, col: 'rgba(255, 206, 196, 0.40)', sh: 'rgba(70, 14, 18, 0.50)' },
      { ang: 2.48, curve: 0.16, col: 'rgba(232, 134, 128, 0.44)', sh: 'rgba(65, 14, 18, 0.50)' },
    ];
    for (const band of bands) {
      ctx.save();
      ctx.rotate(band.ang);
      for (const off of [-0.52, -0.18, 0.16, 0.50]) {
        const y0 = off * b.r;
        const cpY = (off + band.curve) * b.r;
        ctx.strokeStyle = band.sh;
        ctx.lineWidth = 3.2;
        ctx.beginPath(); ctx.moveTo(-b.r * 1.15, y0 + 1.6); ctx.quadraticCurveTo(0, cpY + 1.6, b.r * 1.15, y0 + 1.6); ctx.stroke();
        ctx.strokeStyle = band.col;
        ctx.lineWidth = 1.9;
        ctx.beginPath(); ctx.moveTo(-b.r * 1.15, y0); ctx.quadraticCurveTo(0, cpY, b.r * 1.15, y0); ctx.stroke();
      }
      ctx.restore();
    }
    // Re-apply subtle spherical vignette over threads so strands wrap smoothly around the 3D ball
    const vig = ctx.createRadialGradient(-b.r * 0.28, -b.r * 0.28, b.r * 0.25, 0, 0, b.r * 1.02);
    vig.addColorStop(0, 'rgba(255, 220, 212, 0.16)');
    vig.addColorStop(0.62, 'rgba(0, 0, 0, 0.0)');
    vig.addColorStop(1, 'rgba(34, 6, 10, 0.52)');
    ctx.fillStyle = vig;
    ctx.beginPath(); ctx.arc(0, 0, b.r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // Soft rim sheen
    ctx.strokeStyle = 'rgba(255, 222, 214, 0.28)';
    ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(0, 0, b.r - 0.6, Math.PI * 1.12, Math.PI * 1.72); ctx.stroke();
    ctx.restore();
  }

  // Glowing red laser dot + faint persistence trail
  function drawLaser() {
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

  function drawParticles() {
    for (const p of engine.particles) {
      const t = Math.min(1, p.age / p.life);
      if (p.type === 'heart') {
        const fade = t < 0.2 ? t / 0.2 : Math.pow(1 - (t - 0.2) / 0.8, 1.35);
        const pop = t < 0.16 ? 0.65 + (t / 0.16) * 0.45 : 1.0;
        drawMiniHeart(p.x, p.y, p.size * pop, fade * 0.78);
      } else if (p.type === 'dust') {
        ctx.save(); ctx.globalAlpha = (1 - t) * 0.34; ctx.fillStyle = 'rgba(215, 218, 224, 0.85)';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.6 + t * 1.2), 0, Math.PI * 2); ctx.fill(); ctx.restore();
      } else if (p.type === 'swat_ring') {
        ctx.save(); const alpha = (1 - t) * 0.78;
        ctx.strokeStyle = `rgba(255, 198, 130, ${alpha})`; ctx.shadowColor = `rgba(235, 92, 62, ${alpha * 0.55})`; ctx.shadowBlur = 6;
        ctx.lineWidth = Math.max(1.2, (1 - t) * 3.8); ctx.beginPath(); ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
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
      } else if (p.type === 'anger_mark') {
        ctx.save(); const alpha = t < 0.15 ? t / 0.15 : (1 - t) * 0.85;
        const sc = p.scale * (0.85 + Math.sin(p.age * 16) * 0.1);
        ctx.translate(p.x, p.y); ctx.scale(sc, sc); ctx.strokeStyle = `rgba(232, 74, 74, ${alpha * 0.86})`; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
        for (let a = 0; a < 4; a++) {
          ctx.save(); ctx.rotate((a * Math.PI) / 2 + Math.PI / 4); ctx.beginPath(); ctx.moveTo(6, -4); ctx.quadraticCurveTo(4, 0, 13, 0); ctx.stroke(); ctx.restore();
        }
        ctx.restore();
      }
    }
  }

  function drawSpeechBubble() {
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

    ctx.save();
    ctx.font = `600 ${fontSize}px Vazirmatn, "Segoe UI", Tahoma, sans-serif`;
    ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const textW = ctx.measureText(b.text).width;
    const boxW = Math.ceil(textW + padX * 2);
    const boxH = Math.ceil(fontSize + padY * 2);
    const catTop = lastDrawBox && lastDrawBox.h > 0 ? lastDrawBox.y : engine.y - 208 * sc;
    const headX = engine.x + (engine.state === 'sit' || engine.state === 'loaf' ? -8 * sc : 0);
    const cx = Math.max(boxW * 0.5 + 14, Math.min(viewW - boxW * 0.5 - 14, headX));
    const placeBelow = (catTop - boxH - tailH - 14) < 8;
    const cy = placeBelow ? Math.min(viewH - boxH * 0.5 - 14, engine.y + boxH * 0.5 + tailH + 10) + floatY : (catTop - boxH * 0.5 - tailH - 8) + floatY;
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
    ctx.fillStyle = '#FDF7EE'; ctx.fillText(b.text, cx, cy + 0.5);
    ctx.restore();
  }

  function frameLoop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    updateCursorInteraction(dt);
    engine.update(dt);
    ctx.clearRect(0, 0, viewW, viewH);

    drawFoodBowl();
    const drawInfo = engine.getCurrentDrawInfo();
    drawContactShadow(drawInfo);

    let breathAmp = 0;
    if (engine.state === 'sleep' || engine.state === 'sleep_curled') breathAmp = 0.022;
    else if (engine.state === 'loaf' || engine.state === 'belly') breathAmp = 0.015;
    else if (engine.state === 'pet') breathAmp = 0.016;
    else if (engine.state === 'sit') breathAmp = 0.010;
    else if (engine.state === 'idle') breathAmp = 0.010;
    const breathAmt = (Math.sin(engine.breathPhase) * 0.5 + 0.5) * breathAmp;

    lastDrawBox = drawCatSprite(drawInfo, breathAmt) || lastDrawBox;
    drawYarnBall();
    drawParticles();
    drawSpeechBubble();
    drawLaser();
    requestAnimationFrame(frameLoop);
  }
  requestAnimationFrame(frameLoop);
})();
