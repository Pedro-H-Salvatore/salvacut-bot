'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const validToken = token => typeof token === 'string' && /^\d+:[\w-]{30,}$/.test(token);
function transform(value, decrypt, execute = spawnSync) {
  const operation = decrypt ? 'Unprotect' : 'Protect';
  // Source contains no credentials. The secret travels through stdin, not process arguments.
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$inputBytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
try {
  $outputBytes = [System.Security.Cryptography.ProtectedData]::${operation}($inputBytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
  try { [Console]::Out.Write([Convert]::ToBase64String($outputBytes)) }
  finally { [Array]::Clear($outputBytes, 0, $outputBytes.Length) }
} finally { [Array]::Clear($inputBytes, 0, $inputBytes.Length) }`;
  let result;
  try {
    result = execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { input: value.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 8192 });
  } catch { throw new Error('Não foi possível acessar a proteção de credenciais do Windows.'); }
  if (result.error || result.status !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(result.stdout?.trim() || '')) throw new Error('Não foi possível acessar a proteção de credenciais do Windows.');
  return Buffer.from(result.stdout.trim(), 'base64');
}
class TokenStore {
  constructor(directory, { platform = process.platform, execute = spawnSync } = {}) {
    this.filename = path.join(directory, 'token.dpapi.json'); this.platform = platform; this.execute = execute;
  }
  load() {
    if (this.platform !== 'win32') return null;
    let text;
    try { text = fs.readFileSync(this.filename, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw new Error('Não foi possível ler o token salvo. Use TROCAR-TOKEN.cmd para configurar novamente.'); }
    let plain;
    try {
      const data = JSON.parse(text);
      if (data.version !== 1 || data.protection !== 'windows-dpapi-current-user' || typeof data.ciphertext !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.ciphertext)) throw new Error();
      plain = transform(Buffer.from(data.ciphertext, 'base64'), true, this.execute);
      const token = plain.toString('utf8');
      if (!validToken(token)) throw new Error();
      return token;
    } catch { throw new Error('Não foi possível abrir o token salvo nesta conta do Windows. Use TROCAR-TOKEN.cmd para informar outro token.'); }
    finally { plain?.fill(0); }
  }
  save(token) {
    if (this.platform !== 'win32') throw new Error('Neste sistema, configure TELEGRAM_BOT_TOKEN no ambiente para manter a conexão.');
    if (!validToken(token)) throw new Error('Formato de token inválido.');
    const plain = Buffer.from(token, 'utf8');
    let encrypted;
    try { encrypted = transform(plain, false, this.execute); } finally { plain.fill(0); }
    const temporary = this.filename + '.' + randomUUID() + '.tmp';
    try {
      fs.mkdirSync(path.dirname(this.filename), { recursive: true });
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, protection: 'windows-dpapi-current-user', ciphertext: encrypted.toString('base64') }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, this.filename);
    } catch { throw new Error('Não foi possível salvar o token criptografado. Verifique a permissão da pasta dados.'); }
    finally { encrypted.fill(0); if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
}
module.exports = { TokenStore, validToken, transform };
