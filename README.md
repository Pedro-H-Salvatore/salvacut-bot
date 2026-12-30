# SalvaCut

MVP de agendamento para uma barbearia com um barbeiro. O cliente conversa pelo Telegram ou WhatsApp e o barbeiro administra a agenda em um painel React com Vite.

## Como funciona

- O bot guarda o nome do cliente, informa endereço e horário de funcionamento e redireciona perguntas fora do assunto para o menu.
- O cliente escolhe o serviço, o dia e um horário livre. Na configuração de demonstração, corte e barba duram 30 minutos cada. O combo ocupa uma hora.
- O painel mostra clientes e detalhes dos atendimentos. O barbeiro pode bloquear dias de férias e acompanhar o faturamento dos serviços concluídos.

**Dois clientes podem escolher o mesmo horário?** Sim, se ambos consultarem a agenda enquanto a vaga estiver livre. Na confirmação, o servidor verifica de novo todo o intervalo do serviço dentro de uma transação. Só a primeira reserva que conseguir gravar ocupa a vaga. Por exemplo, um combo das 10h às 11h também impede um corte às 10h30.

Essa garantia vale para os canais ligados à mesma agenda. A demonstração no navegador, o banco local e a agenda na nuvem são independentes.

## Rodar o painel localmente

Instale o Node.js 24 ou superior e o npm. Na raiz do projeto, execute

```sh
npm ci
npm run admin:build
npm run admin:start
```

Acesse [o painel local](http://127.0.0.1:3002). Mantenha o servidor local restrito ao computador, pois ele não exige login. Para desenvolver a interface com recarregamento automático, mantenha o servidor ativo e rode `npm run admin:dev` em outro terminal.

Para experimentar a conversa sem configurar contas, abra [web/index.html](web/index.html). A demonstração salva os dados no navegador.

## Conectar os canais localmente

Copie os arquivos de exemplo para a mesma pasta com o nome `.env`. Configure apenas os canais que deseja usar e execute cada processo em um terminal separado.

| Canal | Configuração | Comando |
| --- | --- | --- |
| [Telegram](telegram/LEIA-ME.md) | Preencha `TELEGRAM_BOT_TOKEN` em uma cópia de [telegram/.env.example](telegram/.env.example). O inicializador confere o nome do bot. Para outro bot, ajuste a validação em [iniciar.cjs](telegram/iniciar.cjs). | `npm start` |
| [WhatsApp Cloud API](whatsapp/LEIA-ME.md) | Preencha uma cópia de [whatsapp/.env.example](whatsapp/.env.example) e configure o webhook HTTPS na Meta conforme o guia do canal. | `npm run start:whatsapp` |

O [painel local](admin/LEIA-ME.md) e os bots compartilham o SQLite local na configuração padrão. Use credenciais de teste separadas para evitar interferência nos webhooks de produção.

## Hospedagem na Vercel

Consulte o [guia da nuvem](cloud/LEIA-ME.md) e o [modelo de variáveis](cloud/.env.example). Configure as credenciais no servidor, incluindo a conexão PostgreSQL, o hash da senha do painel e a chave de sessão. Os webhooks ficam em `/api/webhook/telegram` e `/api/webhook/whatsapp`.

O PostgreSQL do Neon mantém uma linha por agenda em `salvacut_state`. Cada operação bloqueia a linha com `SELECT FOR UPDATE`, aplica as regras em SQLite em memória e persiste o estado em JSONB. Esse desenho atende ao MVP, mas o custo por operação cresce com o histórico.

O [envio por Gmail](cloud/GMAIL.md) é opcional e exige [configuração adicional](cloud/.env.integrations.example). O fluxo padrão não exige aprovação manual do barbeiro nem sinal via Pix. A sincronização com o iCloud não está ativa.

## Testes

```sh
npm test
```

Os testes cobrem, entre outros casos, dois clientes disputando uma vaga. A suíte de nuvem usa um banco de teste local.

## Dados privados

Mantenha tokens, senhas, dados de clientes, bancos e backups fora do Git. No frontend, não use variáveis com prefixo `VITE_` para segredos. Se uma credencial for divulgada, revogue-a no provedor e atualize os ambientes que a utilizam.
