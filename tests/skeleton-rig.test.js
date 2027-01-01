const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCatEngineContext } = require('./helpers');

function makeEngine() {
  const ctx = loadCatEngineContext({ randomValue: 0.5 });
  const engine = new ctx.CatEngine(ctx.manifest, ctx.audioStub);
  engine.applyDisplayInfo({
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    taskbarTop: 1032,
    workLeft: 0,
    workRight: 1920,
    workTop: 0,
    monitors: [{ id: 0, primary: true, left: 0, right: 1920, top: 0, taskbarTop: 1032 }],
    config: { scale: 1.0, perchOnWindows: true },
  });
  return { ...ctx, engine };
}

test('4-segment tail chain propagates traveling wave with tip amplitude > root', () => {
  const { engine } = makeEngine();
  engine.setState('pounce', { bypassGuard: true });
  let maxRoot = 0;
  let maxTip = 0;
  for (let i = 0; i < 60; i++) {
    engine.update(0.02);
    const rig = engine.softBody.rig;
    assert.ok(rig, 'Expected articulated rig state attached to softBody');
    maxRoot = Math.max(maxRoot, Math.abs(rig.tailSegs[0]));
    maxTip = Math.max(maxTip, Math.abs(rig.tailSegs[3]));
  }
  assert.ok(maxTip > maxRoot * 1.25, `Expected tip whip (${maxTip}) > root (${maxRoot})`);
});

test('swat flattens ears into airplane mode while sniff perks ears alert forward', () => {
  const { engine } = makeEngine();
  engine.setState('swat', { bypassGuard: true });
  for (let i = 0; i < 30; i++) engine.update(0.02);
  assert.ok(engine.softBody.rig.earFlatten > 0.55, `Expected airplane ears during swat, got ${engine.softBody.rig.earFlatten}`);

  engine.setState('sniff', { bypassGuard: true });
  for (let i = 0; i < 50; i++) engine.update(0.02);
  assert.ok(engine.softBody.rig.earFlatten < 0.0, `Expected perked forward ears during sniff, got ${engine.softBody.rig.earFlatten}`);
});

test('picked dangle triggers 4-leg out-of-phase paddling and gyro head stabilization', () => {
  const { engine } = makeEngine();
  engine.startDrag(700, 500, { normU: 0.5, normV: 0.28 });
  let maxLegDiff = 0;
  for (let i = 0; i < 90; i++) {
    engine.updateDrag(700 + i * 10, 500, 0.02, 500, 0);
    engine.update(0.02);
    const la = engine.softBody.rig.legAngles;
    maxLegDiff = Math.max(maxLegDiff, Math.abs(la.HL - la.HR));
  }
  const rig = engine.softBody.rig;
  assert.ok(maxLegDiff > 0.08, `Expected diagonal hind leg paddling difference, got ${maxLegDiff}`);
  assert.ok(Math.abs(rig.headRoll) > 0.02, `Expected vestibulo-ocular head roll stabilization, got ${rig.headRoll}`);
});

test('belly pouch soft-tissue jiggle responds to acceleration and damps cleanly', () => {
  const { engine } = makeEngine();
  const rig = engine.softBody.rig;
  engine.mods.skeletonRig.impulseJiggle(rig, { bellyVx: 2.5, bellyVy: -2.0, cheekVel: 3.0 });
  engine.update(0.03);
  assert.ok(Math.abs(rig.bellyX) > 0.005, `Expected belly jiggle displacement, got ${rig.bellyX}`);
  for (let i = 0; i < 80; i++) engine.update(0.02);
  assert.ok(Math.abs(rig.bellyX) < 0.02, `Expected belly jiggle to damp back, got ${rig.bellyX}`);
});

test('cross-state transition triggers anticipation dip & lean and continuous frameFloat stays bounded', () => {
  const { engine, manifest } = makeEngine();
  engine.setState('run', { bypassGuard: true });
  engine.update(0.02);
  assert.ok(Math.abs(engine.softBody.rig.transDip) > 0.002 || Math.abs(engine.softBody.rig.transLean) > 0.002);

  engine.setState('walk', { bypassGuard: true });
  for (let i = 0; i < 50; i++) {
    engine.update(0.016);
    const info = engine.getCurrentDrawInfo();
    assert.ok(Number.isFinite(info.frameFloat));
    assert.ok(info.frameFloat >= 0 && info.frameFloat < manifest.animations.walk.frameCount);
  }
});
