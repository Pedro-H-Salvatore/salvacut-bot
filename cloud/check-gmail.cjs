'use strict';
const path = require('node:path');
process.loadEnvFile(path.join(__dirname, '.env.integrations'));
const mail = require('./mail.cjs');
(async () => {
  if (!mail.configured()) { console.log('Preencha GMAIL_USER, GMAIL_APP_PASSWORD e NOTIFICATION_EMAIL no arquivo cloud/.env.integrations.'); process.exitCode = 1; return; }
  await mail.verify(); console.log('Autenticação Gmail validada. Nenhum e-mail foi enviado.');
})().catch(() => { console.error('Não foi possível autenticar no Gmail. Confira a senha de app, a verificação em duas etapas e a conexão.'); process.exitCode = 1; });
