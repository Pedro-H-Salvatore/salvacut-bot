const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadLocalEnv } = require('../telegram/env.cjs');
function directory(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, 'env-test-'));
  t.after(() => { for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name)); fs.rmdirSync(dir); });
  return dir;
}
test('local env loads values without changing the working directory', t => {
  const dir = directory(t);
  const key = 'SALVACUT_ENV_FILE_TEST';
  const before = process.env[key];
  t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  delete process.env[key];
  fs.writeFileSync(path.join(dir, '.env'), key + '=example-value\n');
  assert.equal(loadLocalEnv(dir), true);
  assert.equal(process.env[key], 'example-value');
});
test('deployment environment takes precedence over the local env file', t => {
  const dir = directory(t);
  const key = 'SALVACUT_ENV_PRIORITY_TEST';
  const before = process.env[key];
  t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  process.env[key] = 'host-value';
  fs.writeFileSync(path.join(dir, '.env'), key + '=file-value\n');
  loadLocalEnv(dir);
  assert.equal(process.env[key], 'host-value');
});
test('missing env file leaves the existing credential paths available', t => {
  assert.equal(loadLocalEnv(directory(t)), false);
});
