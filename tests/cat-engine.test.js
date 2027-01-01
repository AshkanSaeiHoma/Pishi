const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCatEngineContext } = require('./helpers');

test('posture safety graph bridges run -> sleep_curled and sleep_curled -> run', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext();
  const e = new CatEngine(manifest, audioStub);

  e.setState('run', { bypassGuard: true });
  e.setState('sleep_curled');
  assert.equal(e.state, 'walk', 'run -> sleep_curled must bridge via walk');
  assert.ok(e.routineQueue.some((s) => s.state === 'sit'), 'queue should include sit before sleep');

  e.routineQueue = [];
  e.setState('sleep_curled', { bypassGuard: true });
  e.setState('run');
  assert.equal(e.state, 'loaf', 'sleep_curled -> run must wake up via loaf');
  assert.ok(e.routineQueue.some((s) => s.state === 'stretch'), 'queue should include stretch on wakeup');
});

test('paused prevents laser/yarn state takeover while speechBubble still expires', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext();
  const e = new CatEngine(manifest, audioStub);

  e.toggleLaser();
  e.lastCursorX = e.x + 400;
  e.lastCursorY = e.y;
  e.applyConfig({ paused: true });
  const before = e.state;
  e.speechBubble = { text: 'pause test', age: 0, duration: 0.04 };
  e.update(0.05);
  assert.equal(e.state, before);
  assert.equal(e.speechBubble, null);
});

test('dropFoodBowl disables laser, picks wider side, and blocks yarn hijacking', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext();
  const e = new CatEngine(manifest, audioStub);
  let lastStatus = null;
  e.onStatusUpdate = (s) => { lastStatus = s; };

  e.toggleLaser();
  assert.equal(lastStatus.laserActive, true);

  e.x = e._getSurfaceBounds().right - 20;
  e.dropFoodBowl();
  assert.equal(e.laserMode, false);
  assert.equal(e.activeGoal, 'eat_bowl');
  assert.ok(e.foodBowl.x < e.x);

  e.yarnBall = { x: e.x - 400, y: e.y - 22, floorY: e.y, vx: 0, vy: 0, rot: 0, r: 22, dragging: false };
  e.update(0.02);
  assert.equal(e.activeGoal, 'eat_bowl');
  assert.equal(e.state, 'walk');

  e.stopAllToys();
  assert.equal(lastStatus.laserActive, false);
  assert.equal(lastStatus.ballActive, false);
});

test('picked clears activeGoal/manualHold and speechBubble expires during drag', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext();
  const e = new CatEngine(manifest, audioStub);

  e.dropFoodBowl();
  e.manualHold = 8;
  e.setState('picked', { bypassGuard: true });
  assert.equal(e.activeGoal, null);
  assert.equal(e.manualHold, 0);

  e.startDrag(e.x, e.y);
  e.speechBubble = { text: 'dragging', age: 0, duration: 0.03 };
  e.update(0.04);
  assert.equal(e.speechBubble, null);

  // Dragging right (+800 px/s): in Canvas (+y down), CW (+angle) swings dangling body LEFT behind the hand
  e.updateDrag(e.x + 12, e.y, 0.016, 800);
  assert.ok(e.tiltAngle > 0);
  e.endDrag();
});

test('belly trap only triggers on belly frame 2, never when hovering sit paws', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext({ randomValue: 0.15 });
  const e = new CatEngine(manifest, audioStub);

  e.setState('sit', { bypassGuard: true });
  e.lastCursorX = e.x;
  e.lastCursorY = e.y - 10;
  e.swatCooldown = 0;
  e.moodCooldown = 0;
  e.hoverTime = 0.23;
  e.needs.mood = 100;
  e.needs.bond = 100;
  e.applyConfig({ sassiness: 100 });
  e.onPointerHoverMotion(e.x + 6, e.y - 10, true, 0.02);
  assert.equal(e.state, 'pet');

  e.setState('belly', { bypassGuard: true });
  e._setKeyframe(2, 'belly');
  assert.equal(e.getKeyframeFloat('belly'), 2, 'belly keyframe 2 should map cleanly through interpFactor');
  e.swatCooldown = 0;
  e.moodCooldown = 0;
  e.hoverTime = 0.23;
  e.needs.bond = 50;
  e.onPointerHoverMotion(e.x + 6, e.y - 40, true, 0.02);
  assert.equal(e.state, 'swat');
});

test('walk strip stays strictly in valid manifest frame range across full cycle', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext();
  const walkMeta = manifest.animations.walk;
  assert.equal(walkMeta.baseFrameCount || walkMeta.frameCount, 7);
  assert.ok(walkMeta.frameCount >= 7);
  const e = new CatEngine(manifest, audioStub);
  e.setState('walk', { bypassGuard: true });
  const seen = new Set();
  for (let i = 0; i < 80; i++) {
    e.update(0.05);
    assert.ok(e.frameIndex >= 0 && e.frameIndex < walkMeta.frameCount, `frameIndex out of range: ${e.frameIndex}`);
    seen.add(e.frameIndex);
  }
  assert.ok(seen.size >= Math.min(walkMeta.frameCount, 10), `Expected smooth cycling across frames, saw ${seen.size}`);
});

test('needs stay bounded within 0..100 during prolonged sleep and run', () => {
  const { CatEngine, manifest, audioStub } = loadCatEngineContext();
  const e = new CatEngine(manifest, audioStub);
  e.applyConfig({ autonomous: false });

  e.setState('run', { bypassGuard: true, duration: 999 });
  for (let i = 0; i < 600; i++) e.update(0.05);
  for (const [k, v] of Object.entries(e.needs)) {
    assert.ok(v >= 0 && v <= 100, `need ${k} out of bounds after run: ${v}`);
  }

  e.setState('sleep_curled', { bypassGuard: true, duration: 999 });
  for (let i = 0; i < 600; i++) e.update(0.05);
  for (const [k, v] of Object.entries(e.needs)) {
    assert.ok(v >= 0 && v <= 100, `need ${k} out of bounds after sleep: ${v}`);
  }
});
