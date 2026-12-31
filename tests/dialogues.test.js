const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCatEngineContext } = require('./helpers');

test('CatDialogues.pick handles empty, single, and avoids immediate repeats', () => {
  const { sandbox } = loadCatEngineContext({ randomValue: 0 });
  const D = sandbox.window.CatDialogues;

  assert.equal(D.pick([]), '');
  assert.equal(D.pick(['only']), 'only');
  assert.equal(D.pick(['a', 'b'], 'a'), 'b');
  assert.equal(D.pick(['a', 'b'], 'b'), 'a');
});
