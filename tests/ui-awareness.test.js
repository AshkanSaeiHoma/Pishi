const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCatEngineContext } = require('./helpers');

function makeEngine(opts = {}) {
  const ctx = loadCatEngineContext({ randomValue: opts.randomValue ?? 0.1 });
  const engine = new ctx.CatEngine(ctx.manifest, ctx.audioStub);
  engine.applyDisplayInfo({
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    taskbarTop: 1032,
    workLeft: 0,
    workRight: 1920,
    workTop: 0,
    monitors: [{ id: 0, primary: true, left: 0, right: 1920, top: 0, taskbarTop: 1032 }],
    config: { scale: 1.0, perchOnWindows: true, uiAwareness: true, sassiness: 85, ...opts.config },
  });
  return { ...ctx, engine };
}

test('triggerPeekClose walks toward foreground Close button, highlights it, and bats playfully', () => {
  const { engine } = makeEngine({ randomValue: 0.1 });
  engine.setWindowLedges([
    { id: 'w1', l: 200, r: 1200, t: 220, b: 820, z: 0, fg: true, segments: [[200, 1200]] },
  ], 1000);
  engine.perchWindowId = 'w1';
  engine.x = 400;
  engine.y = 220;
  engine.setUiTargets({
    hwnd: 'w1',
    fg: true,
    buttons: [
      { kind: 'minimize', l: 1062, t: 220, r: 1108, b: 252, name: 'Minimize' },
      { kind: 'maximize', l: 1108, t: 220, r: 1154, b: 252, name: 'Maximize' },
      { kind: 'close', l: 1154, t: 220, r: 1200, b: 252, name: 'Close' },
    ],
    tabs: [],
    taskbar: [],
  });

  const started = engine.triggerPeekClose(true);
  assert.equal(started, true);
  assert.equal(engine.state, 'walk');
  assert.equal(engine.activeGoal, 'ui_target');
  assert.equal(engine.uiHighlight.kind, 'close');
  assert.ok(engine.targetX > 1000 && engine.targetX < 1154, `Expected target beside Close, got ${engine.targetX}`);

  // Arrive at target and verify playful tap + Persian dialogue!
  engine.x = engine.targetX;
  engine.mods.uiAwareness.onReachedUiTarget(engine);
  assert.equal(engine.state, 'play_tap');
  assert.equal(engine.tapDir, 1);
  assert.ok(engine.speechBubble && engine.speechBubble.text.length > 0);
});

test('triggerPeekClose falls back to DWM captionButtons when UIA list is empty', () => {
  const { engine } = makeEngine();
  engine.setWindowLedges([
    {
      id: 'w2', l: 200, r: 1000, t: 260, b: 780, z: 0, fg: true,
      segments: [[200, 1000]],
      captionButtons: { l: 860, t: 260, r: 998, b: 294 },
    },
  ], 1000);
  engine.perchWindowId = 'w2';
  engine.x = 500;
  engine.y = 260;

  assert.equal(engine.triggerPeekClose(true), true);
  assert.equal(engine.uiHighlight.kind, 'close');
  assert.ok(engine.uiHighlight.r === 998);
});

test('uiAwareness=false suppresses autonomous UI interactions while highlight still expires', () => {
  const { engine } = makeEngine({ config: { uiAwareness: false } });
  engine.uiCooldown = 0;
  engine.setWindowLedges([{ id: 'w1', l: 100, r: 1000, t: 260, b: 800, z: 0, fg: true, segments: [[100, 1000]] }], 1000);
  engine.setUiTargets({
    hwnd: 'w1',
    fg: true,
    buttons: [{ kind: 'close', l: 954, t: 260, r: 1000, b: 294, name: 'Close' }],
    tabs: [{ kind: 'tab', l: 200, t: 260, r: 340, b: 294, name: 'index.html' }],
    taskbar: [{ kind: 'taskbar_item', l: 600, t: 1032, r: 648, b: 1080, name: 'Code' }],
  });

  assert.equal(engine.mods.uiAwareness.maybeStartUiInteraction(engine), false);
  engine.mods.uiAwareness.setHighlight(engine, { kind: 'close', l: 954, t: 260, r: 1000, b: 294 }, 1.0);
  engine.mods.uiAwareness.updateUiHighlight(engine, 1.2);
  assert.equal(engine.uiHighlight, null);
});

test('autonomous taskbar patrol targets real Windows taskbar icon coordinates', () => {
  const { engine } = makeEngine({ randomValue: 0.1 });
  engine.uiCooldown = 0;
  engine.perchWindowId = null;
  engine.x = 200;
  engine.y = 1032;
  engine.setUiTargets({
    hwnd: '',
    fg: false,
    buttons: [],
    tabs: [],
    taskbar: [
      { kind: 'taskbar_item', l: 720, t: 1032, r: 768, b: 1080, name: 'Chrome' },
    ],
  });

  const started = engine.mods.uiAwareness.maybeStartUiInteraction(engine);
  assert.equal(started, true);
  assert.equal(engine.uiHighlight.kind, 'taskbar_item');
  assert.equal(engine.uiHighlight.name, 'Chrome');
  assert.equal(engine.targetX, 744);
});
