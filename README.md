# SalvaCut ✂️

## Publicação permanente

O painel está em **https://salvacut.vercel.app**, com login e PostgreSQL Neon persistente. O Telegram recebe mensagens por webhook na Vercel e não depende do computador local ligado. Veja [cloud/LEIA-ME.md](cloud/LEIA-ME.md) para arquitetura, configuração e publicação. Após a migração, use o site publicado: o SQLite local é uma cópia de backup e não acompanha a agenda da nuvem.

## Painel de gestão — React + Vite

Clientes e histórico de cortes, agenda, faturamento realizado e previsto, preços e bloqueios de férias/horários compartilhados com os bots. Instale com `npm ci`, gere a interface com `npm run admin:build` e abra com `npm run admin:start` em **http://127.0.0.1:3002**. Veja [admin/LEIA-ME.md](admin/LEIA-ME.md) para instruções e limites do MVP. Há dados fictícios em uma demonstração separada, acessível pelo seletor no topo.

Protótipo de chatbot para uma barbearia fictícia, com demonstração no navegador e integração com Telegram e WhatsApp Cloud API.

## Executar no WhatsApp

A integração oficial usa a mesma agenda e o mesmo atendimento do Telegram, com menus numerados. Veja as instruções em [whatsapp/LEIA-ME.md](whatsapp/LEIA-ME.md). Configure `whatsapp/.env`, execute `npm run start:whatsapp` e conecte o webhook HTTPS no painel Meta.

## Recursos

- Consulta de dias e horários livres nos próximos 14 dias.
- Corte e barba de 30 minutos; corte + barba de 60 minutos.
- Confirmação e cancelamento de reservas.
- Informações de localização e funcionamento.
- Respostas de fallback para assuntos fora do escopo e dados não cadastrados.
- No Telegram, agenda SQLite compartilhada, reservas separadas por cliente e proteção transacional contra sobreposição.
- No Telegram, cadastro do nome no primeiro atendimento, persistente por chat e reutilizado nas próximas reservas. O cliente pode corrigi-lo no menu “Alterar meu nome”.

Todos os dados da barbearia são fictícios: SalvaCut, Avenida Paulista, nº -1. O fechamento às 22h foi informado pelo autor; terça a sábado, abertura às 10h e duração dos serviços são hipóteses para demonstração. Fuso: São Paulo.

## Demonstração visual

Abra `web/index.html` em um navegador moderno. Não requer instalação. As reservas dessa demonstração ficam somente no navegador e são independentes da agenda do Telegram.

## Executar no Telegram

Requer **Node.js 24 ou superior**. Não há pacotes externos para instalar.

1. Crie seu bot no [BotFather oficial](https://t.me/BotFather).
2. Para o bot original, use @SalvaCut_bot. Para usar outro bot, ajuste a verificação de nome de usuário em `telegram/iniciar.cjs`.
3. No Windows, abra `telegram/INICIAR.cmd`. Uma janela permite colar o token e conectar.
4. Alternativamente, execute `npm start` ou `node telegram/iniciar.cjs`. O token pode ser fornecido pela variável de ambiente `TELEGRAM_BOT_TOKEN`; não o coloque no código ou em commits.
5. Aguarde “Conectado”, abra a conversa com o bot e envie `/start`.

### Token em arquivo de ambiente

O iniciador carrega automaticamente o arquivo local telegram/.env. Copie telegram/.env.example para telegram/.env e preencha TELEGRAM_BOT_TOKEN com o token do seu bot. Depois execute npm start ou abra telegram/INICIAR.cmd. O arquivo pode conter a linha TELEGRAM_BOT_TOKEN=SEU_TOKEN, substituindo SEU_TOKEN pela chave real.

O arquivo .env contém a chave em texto simples e é ignorado pelo Git; somente o modelo vazio .env.example é publicado. Não compartilhe o arquivo preenchido. Variáveis já definidas no ambiente do servidor têm prioridade sobre o arquivo; o arquivo tem prioridade sobre a credencial DPAPI salva. Para trocar uma chave configurada em .env, edite esse arquivo e reinicie o programa. TROCAR-TOKEN.cmd altera apenas a credencial DPAPI.

No primeiro atendimento, o bot pergunta o nome. Responda, por exemplo, “Pedro” ou “Meu nome é Pedro”. O cadastro fica vinculado ao chat privado e é reutilizado ao escolher um horário; não é necessário informar o nome a cada corte. O botão “Alterar meu nome” permite corrigir o cadastro. O comando de nome também funciona a qualquer momento. A correção vale para reservas futuras; reservas já confirmadas mantêm o nome registrado na confirmação.

Mantenha o processo em execução para responder. Use Ctrl+C para parar. No Windows, o token validado é salvo criptografado com DPAPI na pasta de dados e reutilizado nas próximas aberturas, sem pedir a chave novamente. Para substituí-lo, feche o bot e abra telegram/TROCAR-TOKEN.cmd. Não execute outro programa ou n8n recebendo mensagens desse mesmo bot ao mesmo tempo.

Guardar a credencial não mantém o computador ligado nem instala inicialização automática. Em hospedagem Linux, use TELEGRAM_BOT_TOKEN no gerenciador de segredos do provedor; o arquivo DPAPI é específico da conta do Windows que o criou.

### Comandos

| Comando | Ação |
| --- | --- |
| `/start` | Abrir o menu |
| `/agendar` | Escolher serviço, dia e horário |
| `/nome Pedro` | Cadastrar ou atualizar o nome do cliente |
| `/nome` | Abrir a alteração do nome cadastrado |
| `/reservas` | Consultar suas reservas |
| `/cancelar` | Abrir reservas e escolher um cancelamento |

Use os botões para selecionar datas e horários. O atendimento usa regras locais, sem modelo de IA. Para confirmar, o banco verifica novamente a disponibilidade.

## Testes

Execute `npm test` (ou `node --test tests/*.test.cjs`). Os testes cobrem agenda, fallbacks, persistência de reservas e nomes, reutilização e correção do nome, bloqueio de conflitos, isolamento por cliente, cancelamento e entrada do token. A integração de rede é simulada nos testes; eles não enviam mensagens reais.

## Arquivos

- `web/`: interface demonstrativa no navegador.
- `telegram/`: bot local, banco de dados e iniciador Windows.
- `tests/`: testes automatizados sem dependências.

## Dados e credenciais

O banco é criado em `telegram/dados/agenda.sqlite`. A pasta de dados, tokens, arquivos de ambiente e logs não devem ser versionados; o `.gitignore` já exclui esses caminhos. Faça backup com o bot parado. Use apenas nomes fictícios durante os testes.

Ao atualizar uma instalação existente, preserve a pasta de dados: a tabela de clientes é criada automaticamente no mesmo banco, sem apagar reservas. Depois de atualizar o código, reinicie o bot para aplicar a mudança. O protótipo visual em `web/` mantém seu fluxo de nome por reserva; o cadastro persistente de cliente desta atualização é específico da integração Telegram.

## Limites

O projeto não está integrado ao WhatsApp ou Google Agenda. Hospedar o código no GitHub não mantém o bot ligado. Para operação contínua é necessário um computador ou servidor em execução. Não inclui painel administrativo, lembretes, controles contra abuso ou monitoramento de produção. Mensagens em grupos são ignoradas; cada chat privado só consulta e cancela as próprias reservas.

O protótipo está preparado para uma única instância, um barbeiro e um banco local. No navegador, o armazenamento não é compartilhado entre dispositivos. No Telegram, a agenda é compartilhada entre os clientes deste processo. Mais detalhes em [telegram/LEIA-ME.md](telegram/LEIA-ME.md).

Referência: [Telegram Bot API](https://core.telegram.org/bots/api).
