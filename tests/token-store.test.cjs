const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TokenStore } = require('../telegram/token-store.cjs');
const dummyToken = '123456789:' + 'test'.repeat(9);
function directory(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, 'token-store-test-'));
  t.after(() => { for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name)); fs.rmdirSync(dir); });
  return dir;
}
function fakeProtection(executable, args, options) {
  assert.equal(executable, 'powershell.exe');
  assert.ok(!args.join(' ').includes(dummyToken));
  assert.ok(!args.includes('-ExecutionPolicy'));
  assert.equal(options.windowsHide, true);
  const input = Buffer.from(options.input, 'base64');
  const decrypt = args.at(-1).includes('::Unprotect(');
  const output = decrypt ? input.subarray(12) : Buffer.concat([Buffer.from('encrypted:::'), input]);
  return { status: 0, stdout: output.toString('base64') };
}
test('saved credentials are reused and can be replaced without affecting the agenda', t => {
  const dir = directory(t);
  fs.writeFileSync(path.join(dir, 'agenda.sqlite'), 'test-agenda');
  const vault = new TokenStore(dir, { platform: 'win32', execute: fakeProtection });
  assert.equal(vault.load(), null);
  vault.save(dummyToken);
  const data = fs.readFileSync(vault.filename, 'utf8');
  assert.ok(!data.includes(dummyToken));
  assert.equal(JSON.parse(data).protection, 'windows-dpapi-current-user');
  assert.equal(new TokenStore(dir, { platform: 'win32', execute: fakeProtection }).load(), dummyToken);
  const replacement = '987654321:' + 'next'.repeat(9);
  vault.save(replacement); assert.equal(vault.load(), replacement);
  assert.equal(fs.readFileSync(path.join(dir, 'agenda.sqlite'), 'utf8'), 'test-agenda');
});
test('protection failures do not overwrite a saved credential or expose it in errors', t => {
  const dir = directory(t);
  const vault = new TokenStore(dir, { platform: 'win32', execute: fakeProtection }); vault.save(dummyToken);
  const original = fs.readFileSync(vault.filename, 'utf8');
  const broken = new TokenStore(dir, { platform: 'win32', execute: () => ({ status: 1, stderr: dummyToken }) });
  assert.throws(() => broken.save(dummyToken), /proteção de credenciais/);
  assert.equal(fs.readFileSync(vault.filename, 'utf8'), original);
  assert.throws(() => broken.load(), /TROCAR-TOKEN/);
});
test('invalid token and unsupported operating systems are never saved in plain text', t => {
  const dir = directory(t);
  const vault = new TokenStore(dir, { platform: 'linux' });
  assert.equal(vault.load(), null);
  assert.throws(() => vault.save(dummyToken), /TELEGRAM_BOT_TOKEN/);
  assert.equal(fs.readdirSync(dir).length, 0);
  assert.throws(() => new TokenStore(dir, { platform: 'win32', execute: fakeProtection }).save('invalid'), /inválido/);
});
test('Windows DPAPI encrypts and decrypts a dummy credential across instances', { skip: process.platform !== 'win32' }, t => {
  const dir = directory(t);
  const vault = new TokenStore(dir); vault.save(dummyToken);
  assert.equal(new TokenStore(dir).load(), dummyToken);
  assert.ok(!fs.readFileSync(vault.filename, 'utf8').includes(dummyToken));
});
