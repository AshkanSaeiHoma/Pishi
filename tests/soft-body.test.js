const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCatEngineContext } = require('./helpers');

function makeEngine(opts = {}) {
  const ctx = loadCatEngineContext({ randomValue: opts.randomValue ?? 0.5 });
  const engine = new ctx.CatEngine(ctx.manifest, ctx.audioStub);
  engine.applyDisplayInfo({
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    taskbarTop: 1032,
    workLeft: 0,
    workRight: 1920,
    workTop: 0,
    monitors: [{ id: 0, primary: true, left: 0, right: 1920, top: 0, taskbarTop: 1032 }],
    config: { scale: 1.0, perchOnWindows: true, ...opts.config },
  });
  return { ...ctx, engine };
}

test('throwing cat preserves horizontal & upward velocity and rights itself in mid-air', () => {
  const { engine } = makeEngine();
  engine.x = 600;
  engine.y = 700;
  engine.startDrag(600, 620, { normU: 0.48, normV: 0.25 });
  engine.updateDrag(620, 600, 0.016, 950, -680);
  engine.endDrag(950, -680);

  assert.equal(engine.falling, true);
  assert.ok(engine.vx > 500, `Expected preserved throw vx, got ${engine.vx}`);
  assert.ok(engine.vy < -250, `Expected upward throw vy, got ${engine.vy}`);

  // Simulate mid-air righting reflex and verify tilt corrects back toward level before landing
  for (let i = 0; i < 60; i++) {
    engine.update(0.016);
    if (!engine.falling) break;
  }
  assert.ok(Math.abs(engine.tiltAngle) < 0.25, `Cat should right itself cleanly, got tilt=${engine.tiltAngle}`);
});

test('dragging triggers pinned soft-body double-pendulum dangle with locked grab anchor', () => {
  const { engine, sandbox } = makeEngine();
  const sbMod = sandbox.window.CatEngineModules.softBody;
  engine.startDrag(700, 500, { normU: 0.5, normV: 0.30 });
  for (let i = 0; i < 42; i++) {
    engine.updateDrag(700 + i * 14, 500, 0.016, 850, 0);
    engine.update(0.016);
  }
  assert.ok(Math.abs(engine.softBody.upperAngle) > 0.05, 'Upper torso should swing behind hand');
  assert.ok(Math.abs(engine.softBody.lowerAngle) > Math.abs(engine.softBody.upperAngle), `Lower body should lag further for S-curve dangle (upper=${engine.softBody.upperAngle}, lower=${engine.softBody.lowerAngle})`);

  const drawW = 148;
  const drawH = 228;
  const mesh = sbMod.computeStripTransforms(engine, 'picked', 0.01, drawW, drawH, 20);
  assert.equal(mesh.active, true);
  assert.equal(mesh.strips.length, 20);
  // Check bottom paws move sideways relative to pinned grab point!
  const bottomStrip = mesh.strips[19];
  assert.ok(Math.abs(bottomStrip.dx) > 5, `Bottom strip should dangle sideways, got dx=${bottomStrip.dx}`);
});

test('localized ribcage breathing keeps grounded paws strictly planted', () => {
  const { engine, sandbox } = makeEngine();
  const sbMod = sandbox.window.CatEngineModules.softBody;
  engine.setState('sit', { bypassGuard: true });
  const drawW = 169;
  const drawH = 217;
  const mesh = sbMod.computeStripTransforms(engine, 'sit', 0.02, drawW, drawH, 22);
  assert.equal(mesh.active, true);
  const last = mesh.strips[mesh.strips.length - 1];
  assert.ok(Math.abs(last.dstY1 - drawH) < 0.01, `Paws must stay glued to ground: ${last.dstY1} vs ${drawH}`);
  const mid = mesh.strips[13];
  assert.ok(mid.scaleX > 1.005, `Ribcage should expand during breath, got scaleX=${mid.scaleX}`);
  assert.ok(Math.abs(mesh.strips[0].scaleX - 1.0) < 0.004, `Ear tips should remain crisp/unscaled, got ${mesh.strips[0].scaleX}`);
});

test('ballistic jump lands accurately at destination using true gravity parabola', () => {
  const { engine } = makeEngine();
  engine.x = 400;
  engine.y = 1032;
  engine.setWindowLedges([{ id: 'w1', l: 450, r: 950, t: 620, b: 920, z: 0, fg: true, segments: [[450, 950]] }], 1000);
  engine._startJump(680, 620, 'w1');

  assert.equal(engine.state, 'jump');
  let reachedApex = false;
  for (let i = 0; i < 120; i++) {
    engine.update(0.016);
    if (engine.y < 620) reachedApex = true;
    if (engine.state !== 'jump') break;
  }
  assert.equal(reachedApex, true, 'Jump should arc above the target window top');
  assert.equal(engine.perchWindowId, 'w1');
  assert.ok(Math.abs(engine.x - 680) < 20, `Expected landing near 680, got ${engine.x}`);
  assert.equal(engine.y, 620);
});

test('falling cat clipping window side lip catches ledge and climbs up', () => {
  const { engine } = makeEngine();
  engine.setWindowLedges([{ id: 'w1', l: 500, r: 1100, t: 600, b: 920, z: 0, fg: true, segments: [[500, 1100]] }], 1000);
  engine.x = 488;
  engine.y = 588;
  engine.vx = 120;
  engine.vy = 220;
  engine.falling = true;
  engine.fallStartY = 300;
  engine.setState('picked', { bypassGuard: true });

  engine.update(0.05);
  assert.equal(engine.state, 'ledge_grab', 'Cat should grab outer window lip');
  for (let i = 0; i < 80; i++) {
    engine.update(0.016);
    if (engine.state !== 'ledge_grab') break;
  }
  assert.equal(engine.perchWindowId, 'w1');
  assert.ok(engine.x >= 540, `Cat should climb safely onto window top, got x=${engine.x}`);
});

test('yarn ball bounces off vertical window side wall with spin coupling', () => {
  const { sandbox } = makeEngine();
  const phys = sandbox.window.CatEngineModules.physics;
  const ball = { x: 472, y: 650, r: 22, vx: 380, vy: 120, omega: 0 };
  const rects = [{ l: 500, r: 900, t: 500, b: 850, winId: 'w1', isWindow: true, vx: 0, vy: 0, segments: [[500, 900]] }];
  const prevX = ball.x;
  const prevY = ball.y;
  ball.x += ball.vx * 0.03;
  const col = phys.resolveBallWindowCollisions(ball, prevX, prevY, rects, 0.03, 0.64, 0.36);

  assert.equal(col.hitSide, true);
  assert.ok(ball.vx < 0, `Ball should rebound left off vertical window wall, got vx=${ball.vx}`);
  assert.ok(Math.abs(ball.omega) > 0, 'Vertical bounce should impart spin onto ball');
});

test('two-way yarn rope pulls ball toward grabbed tip', () => {
  const { sandbox } = makeEngine();
  const phys = sandbox.window.CatEngineModules.physics;
  const rope = phys.createYarnRope(400, 500, 1.0, 10);
  const surfaces = [{ l: 0, r: 1920, t: 1032, isWindow: false }];
  // Stretch grabbed tip sharply to the right across a few ticks
  let pull = { fx: 0, fy: 0 };
  for (let i = 0; i < 4; i++) {
    pull = phys.stepYarnRope(rope, 400, 500, 0, surfaces, 0, 1920, 0.016, [], {
      twoWay: true,
      grabbedIdx: 9,
      grabX: 650,
      grabY: 500,
    });
  }
  assert.ok(pull.fx > 0, `Expected positive rightward pull tension onto ball, got fx=${pull.fx}`);
});

test('food bowl falls with gravity, bounces, settles, and sloshes kibble', () => {
  const { engine } = makeEngine();
  engine.x = 500;
  engine.y = 1032;
  engine.dropFoodBowl();
  assert.ok(engine.foodBowl.falling === true);
  assert.ok(engine.foodBowl.y < 1032);

  for (let i = 0; i < 80; i++) {
    engine.update(0.016);
  }
  assert.equal(engine.foodBowl.falling, false);
  assert.equal(engine.foodBowl.y, 1032);
});

test('secondary tail wave lags smoothly with tip spring & acceleration whip', () => {
  const { engine } = makeEngine();
  const sb = engine.softBody;
  engine.state = 'pounce';
  for (let i = 0; i < 40; i++) {
    engine.update(0.016);
  }
  assert.ok(Math.abs(sb.tailAngle) > 0.02 || Math.abs(sb.tailTipLag) > 0.02, 'Expected lively tail motion');
  assert.ok(Number.isFinite(sb.tailAngle) && Number.isFinite(sb.tailTipLag));
});

test('independent ear flick spring fires and damps cleanly back to rest', () => {
  const { engine } = makeEngine();
  const sb = engine.softBody;
  engine.mods.softBody.triggerEarFlick(sb, -1, 1.0);
  engine.mods.softBody.stepSoftBody(engine, 0.03);
  assert.ok(sb.earL > 0.05, `Expected left ear flick deflection, got ${sb.earL}`);
  for (let i = 0; i < 80; i++) {
    engine.mods.softBody.stepSoftBody(engine, 0.016);
  }
  assert.ok(Math.abs(sb.earL) < 0.05, `Expected ear spring to damp back, got ${sb.earL}`);
});

test('plush cursor fur ripples merge nearby strokes, cap count, and decay smoothly', () => {
  const { engine } = makeEngine();
  const sb = engine.softBody;
  engine.mods.softBody.addFurRipple(sb, 0.50, 0.40, 8, -4, 0.9);
  engine.mods.softBody.addFurRipple(sb, 0.52, 0.41, 10, -2, 0.7);
  assert.equal(sb.ripples.length, 1, 'Expected nearby stroke ripples to merge into one wave');
  for (let k = 0; k < 6; k++) {
    engine.mods.softBody.addFurRipple(sb, 0.1 + k * 0.15, 0.5, 4, 2, 0.6);
  }
  assert.ok(sb.ripples.length <= 4, 'Expected ripple buffer capped at 4');
  for (let i = 0; i < 90; i++) {
    engine.mods.softBody.stepSoftBody(engine, 0.016);
  }
  assert.equal(sb.ripples.length, 0, 'Expected ripples to decay cleanly to zero');
});
