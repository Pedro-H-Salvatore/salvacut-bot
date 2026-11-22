# SalvaCut na Vercel

Frontend React/Vite, API Node.js e PostgreSQL Neon. Os bots usam webhooks HTTPS e compartilham a mesma agenda persistente; não precisam do computador local ligado.

## Acesso

O painel exige uma senha. O servidor armazena somente o hash scrypt em `ADMIN_PASSWORD_HASH`; o acesso usa cookie HttpOnly, Secure e SameSite, com validade de 12 horas, assinatura HMAC e limite de tentativas de login no PostgreSQL. As chaves e os tokens ficam nas variáveis protegidas da Vercel. Nenhuma variável VITE contém credenciais.

A senha inicial deste ambiente foi entregue ao proprietário em arquivo privado fora do repositório. Para trocar a senha, gere um novo hash scrypt pelo módulo `cloud/auth.cjs`, atualize `ADMIN_PASSWORD_HASH` e rotacione `SESSION_SECRET` para encerrar sessões existentes. Faça um novo deploy. Não armazene senha no código.

## Persistência deste MVP

O banco PostgreSQL contém `salvacut_state`: uma linha para a agenda real e outra para demonstração. Cada operação carrega as tabelas de domínio em SQLite em memória, reutiliza as regras existentes e persiste o estado como JSONB. O arquivo SQLite local não é usado em produção.

Todas as operações passam por transação e bloqueio `SELECT … FOR UPDATE` da linha correspondente. Isso serializa confirmações e bloqueios entre instâncias serverless e impede sobreposição de horários. O estado em memória é descartado após cada operação; o PostgreSQL é a fonte persistente.

Essa arquitetura preserva a lógica existente e é adequada para o MVP de uma barbearia. Há custo proporcional ao tamanho do histórico em cada operação. Para volume maior ou múltiplas barbearias, migre para tabelas relacionais por entidade e consultas paginadas. Não interprete o MVP como uma arquitetura de escala ilimitada.

## Webhooks

- Telegram: `/api/webhook/telegram`, com `TELEGRAM_WEBHOOK_SECRET` configurado no `setWebhook`. Não execute o polling local para o mesmo bot. Updates anteriores ao offset importado e IDs já processados são ignorados.
- WhatsApp: `/api/webhook/whatsapp`. Configure esse endereço e o token de verificação no painel Meta. A assinatura HMAC usa a chave secreta do app. A restrição Meta `131031` continua exigindo resolução na própria Meta.

Os webhooks gravam alterações de estado e respostas pendentes na mesma transação PostgreSQL. Os envios externos acontecem após o commit, com uma concessão temporária para evitar envio concorrente e preservar a ordem por cliente. Falhas temporárias ficam na fila; novos eventos e o cron diário tentam novamente. No plano gratuito da Vercel o cron configurado é diário, portanto este MVP não oferece retentativa imediata garantida quando não há novas mensagens. Uma falha após a API aceitar uma mensagem pode ocasionar uma repetição no reenvio.

O campo `sent` significa aceitação pela API, não entrega confirmada ao celular. Erros de entrega do WhatsApp são armazenados separadamente sem imprimir credenciais.

## Publicar alterações

```sh
npm ci
npm test
npm run admin:build
npx vercel deploy --prod
```

`vercel.json` configura a saída Vite, a função de API, as rotas e os cabeçalhos de segurança. `.vercelignore` exclui bancos locais, arquivos de ambiente, testes e credenciais do upload. A integração Neon fornece `DATABASE_URL`. Consulte `cloud/.env.example` para os nomes das outras variáveis.

## Migração e backup

A migração inicial exige parar os gravadores locais, carregar a conexão de produção em `cloud/.env.database` e executar `node --use-system-ca cloud/migrate.cjs`. Esse comando salva backup em `admin/dados/pre-cloud-backup.json`, copia os dados e recusa sobrescrever uma agenda remota que já contenha clientes ou atendimentos.

Depois da migração, use o endereço publicado como painel principal. A antiga cópia SQLite fica como backup e não acompanha as alterações da nuvem. Não volte a usar o painel local como se fosse a agenda de produção.

Configure uma rotina de backup e retenção apropriada antes de uso comercial contínuo. Os limites e a retenção do plano gratuito dependem dos provedores.
