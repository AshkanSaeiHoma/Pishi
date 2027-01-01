const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadCatEngineContext({ randomValue = 0.5 } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'sprites', 'manifest.json'), 'utf8'));
  const mathObj = Object.create(Math);
  if (typeof randomValue === 'number') {
    mathObj.random = () => randomValue;
  }
  const sandbox = {
    window: { innerWidth: 1920, innerHeight: 1080 },
    console,
    Math: mathObj,
    Date,
    Array,
    Object,
    Boolean,
    Number,
    String,
    JSON,
  };
  vm.createContext(sandbox);

  const files = [
    'src/constants.js',
    'src/dialogues.js',
    'src/engine/physics.js',
    'src/engine/soft-body.js',
    'src/engine/skeleton-rig.js',
    'src/engine/ui-awareness.js',
    'src/engine/particles.js',
    'src/engine/toys.js',
    'src/engine/interactions.js',
    'src/engine/brain.js',
    'src/cat-engine.js',
  ];
  for (const rel of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
  }

  const audioStub = {
    setEnabled() {},
    setVolume() {},
    stopPurr() {},
    stopEating() {},
    startPurr() {},
    startEating() {},
    playChirp() {},
    playBegMeow() {},
    playGrowl() {},
    playHiss() {},
    playSwat() {},
    playSoftTap() {},
    playChatter() {},
    playSniff() {},
    playLand() {},
  };

  return { sandbox, manifest, audioStub, CatEngine: sandbox.window.CatEngine };
}

module.exports = { ROOT, loadCatEngineContext };
