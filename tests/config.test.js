const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const constants = require('../src/constants');
const { ROOT } = require('./helpers');

test('shared constants cover every valid state with label and posture tier', () => {
  assert.ok(constants.VALID_STATES.length > 0);
  for (const st of constants.VALID_STATES) {
    assert.equal(typeof constants.STATE_LABELS[st], 'string');
    assert.equal(typeof constants.POSTURE_TIER[st], 'string');
  }
  for (const [key, { min, max }] of Object.entries(constants.CONFIG_BOUNDS)) {
    assert.ok(constants.DEFAULT_CONFIG[key] >= min && constants.DEFAULT_CONFIG[key] <= max, `default ${key} out of bounds`);
  }
});

test('main.js sanitizeConfigPatch clamps, drops unknown/NaN fields, and writes atomically', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const sanStart = mainSrc.indexOf('function clampNumber(');
  const sanEnd = mainSrc.indexOf('function hardenWindow(');
  const saveStart = mainSrc.indexOf('function writeConfigAtomic()');
  const saveEnd = mainSrc.indexOf('function getLoginItemOptions()');
  assert.ok(sanStart > 0 && sanEnd > sanStart && saveStart > 0 && saveEnd > saveStart);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kitten-test-'));
  const cfgPath = path.join(tmpDir, 'cat-config.json');
  const box = {
    fs,
    path,
    CONFIG_PATH: cfgPath,
    CONFIG_BOUNDS: constants.CONFIG_BOUNDS,
    DEFAULT_CONFIG: constants.DEFAULT_CONFIG,
    Math,
    Number,
    Boolean,
    Object,
    JSON,
    setTimeout,
    clearTimeout,
    saveConfigTimer: null,
  };
  vm.createContext(box);
  vm.runInContext(
    `${mainSrc.slice(sanStart, sanEnd)}\nlet config = { ...DEFAULT_CONFIG };\n${mainSrc.slice(saveStart, saveEnd)}`,
    box
  );

  const cleaned = JSON.parse(JSON.stringify(box.sanitizeConfigPatch({
    scale: 99,
    volume: -10,
    sassiness: 'not-a-number',
    vibeIntervalSec: 5,
    bond: 1,
    paused: 1,
    unknownProp: 'ignored',
  })));
  assert.deepEqual(cleaned, {
    scale: 1.75,
    volume: 0,
    vibeIntervalSec: 30,
    bond: 10,
    paused: true,
  });

  box.writeConfigAtomic();
  assert.ok(fs.existsSync(cfgPath));
  assert.ok(!fs.existsSync(`${cfgPath}.tmp`));
  assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).scale, constants.DEFAULT_CONFIG.scale);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
