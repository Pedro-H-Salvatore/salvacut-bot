'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { Store } = require('./store.cjs');
const { Bot } = require('./bot.cjs');
const { windowsTokenPrompt } = require('./token-dialog.cjs');
const { TokenStore, validToken } = require('./token-store.cjs');
const { loadLocalEnv } = require('./env.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
class ApiError extends Error { constructor(code, retryAfter) { super(`Telegram: erro ${code}`); this.code = code; this.retryAfter = retryAfter; } }
async function secretPrompt() {
  if (!process.stdin.isTTY) throw new Error('Defina TELEGRAM_BOT_TOKEN no ambiente ou execute em um terminal interativo.');
  process.stdout.write('Cole o token do BotFather com Ctrl+V ou botao direito e pressione Enter (aparecem apenas asteriscos): ');
  return new Promise((resolve, reject) => {
    let value = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const cleanup = () => { process.stdin.removeListener('data', onData); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); };
    const onData = chunk => {
      for (const char of chunk) {
        if (char === '\u0003') { cleanup(); reject(new Error('Inicialização cancelada.')); return; }
        if (char === '\r' || char === '\n') { cleanup(); resolve(value.trim()); return; }
        if (char === '\u007f' || char === '\b') { if (value.length) { value = value.slice(0, -1); process.stdout.write('\b \b'); } }
        else if (/[\w:-]/.test(char)) { value += char; process.stdout.write('*'); }
      }
    };
    process.stdin.on('data', onData);
  });
}
async function main() {
  console.log('SalvaCut · Bot de demonstração do Telegram\nNode.js 24 ou superior. Não compartilhe o token no chat.\n');
  loadLocalEnv();
  const useDialog = process.platform === 'win32' && !process.argv.includes('--terminal');
  const dir = path.join(__dirname, 'dados');
  const tokenStore = new TokenStore(dir);
  const replaceToken = process.argv.includes('--trocar-token');
  const environmentToken = replaceToken ? null : process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (environmentToken) console.log('Usando o token configurado no ambiente ou no arquivo .env.');
  const savedToken = environmentToken || replaceToken ? null : tokenStore.load();
  if (savedToken) console.log('Usando o token salvo com a proteção do Windows.');
  if (!environmentToken && !savedToken && useDialog) console.log('Uma janela vai abrir. Cole o token uma vez; após a validação, ele será salvo criptografado neste computador.');
  const prompted = !environmentToken && !savedToken;
  const token = (environmentToken || savedToken || await (useDialog ? windowsTokenPrompt() : secretPrompt())).trim();
  if (!validToken(token)) throw new Error('Formato de token inválido. Confira o token gerado pelo BotFather.');
  async function api(method, body) {
    let response;
    try {
      response = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(method === 'getUpdates' ? 40000 : 15000) });
    } catch { throw new Error('Falha de rede ao acessar o Telegram. Verifique sua conexão.'); }
    let data;
    try { data = await response.json(); } catch { throw new Error('O Telegram retornou uma resposta inválida.'); }
    if (!data.ok) throw new ApiError(data.error_code || response.status, data.parameters?.retry_after);
    return data.result;
  }
  let me;
  try { me = await api('getMe'); }
  catch (error) {
    if ([401, 404].includes(error.code)) throw new Error('Token inválido ou revogado. Atualize TELEGRAM_BOT_TOKEN no arquivo .env/ambiente ou use TROCAR-TOKEN.cmd para atualizar a credencial protegida.');
    throw error;
  }
  if (me.username?.toLowerCase() !== 'salvacut_bot') throw new Error('O token pertence a outro bot. Use o token de @SalvaCut_bot.');
  const webhook = await api('getWebhookInfo');
  if (webhook.url) throw new Error('Este bot já usa um webhook. Pare a outra integração e remova o webhook antes de usar este modo local.');
  if (prompted && process.platform === 'win32') {
    tokenStore.save(token);
    console.log('Token validado e salvo criptografado. Nas próximas aberturas, não será necessário colar novamente.');
  }
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'processo.lock');
  let descriptor;
  try { descriptor = fs.openSync(lock, 'wx'); fs.writeFileSync(descriptor, String(process.pid)); }
  catch { throw new Error('Já existe uma execução ou um arquivo de bloqueio. Feche o outro bot. Se ele encerrou inesperadamente, remova dados/processo.lock e tente novamente.'); }
  const store = new Store(path.join(dir, 'agenda.sqlite'));
  const bot = new Bot(store, api);
  let stopped = false;
  const stop = () => { stopped = true; };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  console.log(`Conectado a @${me.username}. Abra https://t.me/${me.username} e envie /start.\nMantenha esta janela aberta. Ctrl+C encerra o atendimento.\nAs reservas são fictícias e ficam em dados/agenda.sqlite.\n`);
  try {
    while (!stopped) {
      try {
        const offset = Number(store.getMeta('offset') || 0);
        const updates = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
        for (const update of updates) {
          if (stopped) break;
          try { await bot.update(update); }
          catch (error) {
            console.error(`Atendimento interrompido: ${error instanceof ApiError ? error.message : 'falha ao processar ou salvar a operação'}. Consulte /reservas antes de repetir uma confirmação.`);
            // Do not automatically replay a partially completed operation or expose message contents.
            if (error.retryAfter) await pause(Math.min(error.retryAfter, 60) * 1000);
          }
          store.setMeta('offset', update.update_id + 1);
        }
      } catch (error) {
        if ([401, 404].includes(error.code)) throw new Error('Token inválido ou revogado. Abra TROCAR-TOKEN.cmd para atualizá-lo.');
        if (error.code === 409) throw new Error('Outro processo está recebendo mensagens deste bot. Encerre a outra execução e tente novamente.');
        console.error('Conexão indisponível. Nova tentativa em alguns segundos.');
        await pause(Math.min(error.retryAfter || 5, 60) * 1000);
      }
    }
  } finally { store.close(); fs.closeSync(descriptor); fs.unlinkSync(lock); }
}
if (require.main === module) main().catch(error => { console.error(error instanceof ApiError ? `${error.message}. Confira o token e a conexão.` : error.message); process.exitCode = 1; });
