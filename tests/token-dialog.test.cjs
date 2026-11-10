const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { windowsTokenPrompt, dialogScript } = require('../telegram/token-dialog.cjs');
function launchWith(value, code = 0) {
  return (executable, args, options) => {
    assert.equal(executable, 'powershell.exe');
    assert.ok(args.includes('-STA'));
    assert.ok(!args.includes('-ExecutionPolicy'));
    assert.equal(options.windowsHide, true);
    assert.ok(!args.some(a => a.includes('test-secret-value')));
    const child = new EventEmitter(); child.stdout = new PassThrough();
    queueMicrotask(() => { child.stdout.write(value); child.emit('close', code); });
    return child;
  };
}
test('dialog returns the entered secret only to its caller', async () => {
  assert.equal(await windowsTokenPrompt(launchWith(' test-secret-value ')), 'test-secret-value');
  assert.match(dialogScript, /UseSystemPasswordChar = \$true/);
  assert.match(dialogScript, /Clipboard\]::GetText/);
});
test('closing dialog cancels without starting the bot', async () => {
  await assert.rejects(windowsTokenPrompt(launchWith('')), /cancelada/);
});
test('failed dialog has an actionable terminal fallback', async () => {
  await assert.rejects(windowsTokenPrompt(launchWith('', 1)), /--terminal/);
});
