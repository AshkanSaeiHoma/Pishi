const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCatEngineContext } = require('./helpers');

test('visible-segment occlusion keeps cat walking only on unobstructed window ledge spans', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext({ randomValue: 0.5 });
  const engine = new CatEngine(manifest, audioStub);
  engine.applyDisplayInfo({
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    taskbarTop: 1032,
    workLeft: 0,
    workRight: 1920,
    workTop: 0,
    monitors: [{ id: 0, primary: true, left: 0, right: 1920, top: 0, taskbarTop: 1032 }],
    config: { scale: 1.0, perchOnWindows: true },
  });

  // Window 1 spans 200..1200, but its middle is occluded by another window so only 200..650 and 900..1200 are visible
  engine.perchWindowId = 'win1';
  engine.x = 420;
  engine.y = 400;
  engine.setWindowLedges([
    { id: 'win1', l: 200, r: 1200, t: 400, b: 900, z: 1, fg: false, segments: [[200, 650], [900, 1200]] },
  ], 1000);

  const bounds = engine._getSurfaceBounds();
  assert.equal(bounds.rawL, 200);
  assert.equal(bounds.rawR, 650);
  assert.ok(bounds.right < 650);
});

test('fast horizontal window yank causes slip or detachment with inherited velocity', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext({ randomValue: 0.5 });
  const engine = new CatEngine(manifest, audioStub);
  engine.applyDisplayInfo({
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    taskbarTop: 1032,
    workLeft: 0,
    workRight: 1920,
    workTop: 0,
    monitors: [{ id: 0, primary: true, left: 0, right: 1920, top: 0, taskbarTop: 1032 }],
    config: { scale: 1.0, perchOnWindows: true },
  });

  engine.perchWindowId = 'w1';
  engine.x = 500;
  engine.y = 400;
  engine.setState('walk', { bypassGuard: true });
  engine.setWindowLedges([{ id: 'w1', l: 200, r: 900, t: 400, b: 800, z: 0, fg: true, vx: 0, vy: 0 }], 1000);
  // Sudden fast jerk right (16ms later)
  engine.setWindowLedges([{ id: 'w1', l: 224, r: 924, t: 400, b: 800, z: 0, fg: true, vx: 1500, vy: 0 }], 1016);

  assert.ok(engine.falling || Math.abs(engine.slipVx) > 20, 'Cat should slip or detach on fast window yank');
});

test('sudden downward window drop detaches cat into gravity fall', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext({ randomValue: 0.5 });
  const engine = new CatEngine(manifest, audioStub);
  engine.applyDisplayInfo({
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    taskbarTop: 1032,
    workLeft: 0,
    workRight: 1920,
    workTop: 0,
    monitors: [{ id: 0, primary: true, left: 0, right: 1920, top: 0, taskbarTop: 1032 }],
    config: { scale: 1.0, perchOnWindows: true },
  });

  engine.perchWindowId = 'w1';
  engine.x = 500;
  engine.y = 400;
  engine.setWindowLedges([{ id: 'w1', l: 200, r: 900, t: 400, b: 800, z: 0, fg: true, vx: 0, vy: 0 }], 1000);
  engine.setWindowLedges([{ id: 'w1', l: 200, r: 900, t: 425, b: 825, z: 0, fg: true, vx: 0, vy: 1500 }], 1016);

  assert.equal(engine.falling, true);
  assert.equal(engine.perchWindowId, null);
});

test('Verlet yarn rope maintains constraints and drapes over window ledges', () => {
  const { sandbox } = loadCatEngineContext();
  const phys = sandbox.window.CatEngineModules.physics;
  const rope = phys.createYarnRope(400, 350, 1.0, 10);
  const surfaces = [{ l: 200, r: 800, t: 380, winId: 'w1', isWindow: true }];

  for (let i = 0; i < 60; i++) {
    phys.stepYarnRope(rope, 400, 350, 0, surfaces, 0, 1920, 0.016);
  }

  for (const n of rope.nodes) {
    assert.ok(n.y <= 381.0, `Rope node fell through ledge: y=${n.y}`);
  }
  const tailDist = Math.hypot(
    rope.nodes[1].x - rope.nodes[0].x,
    rope.nodes[1].y - rope.nodes[0].y
  );
  assert.ok(tailDist > rope.segLen * 0.6 && tailDist < rope.segLen * 1.4, `Rope segment stretched unexpectedly: ${tailDist}`);
});

test('kibble crumbs bounce and settle on visible window ledges', () => {
  const { sandbox } = loadCatEngineContext();
  const phys = sandbox.window.CatEngineModules.physics;
  const p = { type: 'kibble_crumb', x: 300, y: 360, vx: 40, vy: -80, size: 4, gravity: 960, restitution: 0.4 };
  const surfaces = [{ l: 100, r: 600, t: 400, winId: 'w1', isWindow: true }];

  let hit = false;
  for (let i = 0; i < 80; i++) {
    if (phys.stepCollidingParticle(p, surfaces, 0.016)) hit = true;
  }
  assert.equal(hit, true);
  assert.ok(p.y <= 400 && p.y >= 394, `Crumb did not rest on ledge: y=${p.y}`);
});
