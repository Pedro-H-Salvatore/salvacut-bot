# SalvaCut no Telegram

Integração local preparada para @SalvaCut_bot. Não inclui tokens nem chaves. Requer Node.js 24 ou superior; não usa dependências externas, n8n, domínio ou servidor público.

Os iniciadores usam a opção --use-system-ca do Node para também confiar nos certificados instalados no sistema operacional. Isso resolve falhas UNABLE_TO_VERIFY_LEAF_SIGNATURE em ambientes com certificados locais confiáveis e mantém a validação HTTPS ativa. Ao iniciar manualmente, use node --use-system-ca iniciar.cjs (adicione --terminal ao final se necessário).

## Primeiro teste

Também é possível configurar o token em um arquivo .env nesta pasta. Copie .env.example para .env e preencha TELEGRAM_BOT_TOKEN com o valor do BotFather. O iniciador lê esse arquivo automaticamente, inclusive ao abrir INICIAR.cmd. Nesse modo, não é necessário usar a janela de colagem. O arquivo guarda o token em texto simples: mantenha-o local e fora de compartilhamentos. Ele é ignorado pelo Git e não é incluído nos ZIPs públicos do projeto.

Prioridade da configuração: variável do ambiente do servidor, depois arquivo .env, depois token DPAPI salvo, depois janela de entrada. Para atualizar um token configurado em .env, edite o arquivo e reinicie. TROCAR-TOKEN.cmd altera somente a credencial DPAPI, sem modificar .env.

1. No BotFather oficial, use `/revoke` para revogar o token compartilhado e gerar um substituto para @SalvaCut_bot. Não envie o novo token no chat.
2. Abra `INICIAR.cmd` nesta pasta (ou execute `node iniciar.cjs` em um terminal nesta pasta).
3. Na primeira execução no Windows, uma janela abre com um campo de token. Use Ctrl+V no campo ou clique em **Colar token** e depois em **Conectar**. Após validar o token e a identidade do bot, ele é salvo com a proteção DPAPI do Windows em `dados/token.dpapi.json`. Nas próximas execuções, o programa lê esse arquivo sem pedir a chave novamente. Também é possível fornecer a variável de ambiente `TELEGRAM_BOT_TOKEN`, que tem prioridade e não é copiada para o arquivo.
4. Aguarde a mensagem “Conectado a @SalvaCut_bot”.
5. Abra https://t.me/SalvaCut_bot e envie `/start`.
6. No primeiro atendimento, informe seu nome (exemplo: “Pedro” ou “Meu nome é Pedro”). Ele será salvo e reutilizado nos próximos agendamentos. Use nomes fictícios.
7. Escolha serviço, dia e horário e confirme pelo botão. O nome cadastrado aparece no resumo sem uma nova pergunta. Para corrigir o cadastro, use “Alterar meu nome” ou `/nome Pedro`.

Mantenha o computador ligado e o processo em execução. Ctrl+C encerra o atendimento; pode demorar até terminar a consulta de mensagens em andamento (cerca de 40 segundos). O arquivo INICIAR.cmd apenas facilita a abertura; fechar a janela desliga o bot. Guardar o token não instala um serviço nem inicia o programa automaticamente com o Windows.

Para substituir o token salvo, feche o bot e abra **TROCAR-TOKEN.cmd**. O programa só substitui o arquivo após validar a nova credencial com o Telegram; cancelar a janela ou fornecer um token inválido preserva a credencial anterior. O arquivo criptografado é vinculado à conta do Windows que o criou; em outro computador ou usuário, informe o token novamente. Revogar o token no BotFather continua invalidando o acesso. Nunca publique o arquivo de credenciais ou a pasta de dados.

Se a janela não abrir, execute `node iniciar.cjs --terminal`. Nesse modo, cole com Ctrl+V ou botão direito e pressione Enter. Aparecem apenas asteriscos. No iniciador antigo, nenhum caractere aparecia, mesmo quando a colagem funcionava.

## Recursos

- Atendimento individual, separado por chat; mensagens em grupos são ignoradas.
- Menu com serviços, localização fictícia e horário de funcionamento.
- Próximos 14 dias, terça a sábado, das 10h às 22h, fuso São Paulo.
- Corte/barba de 30 minutos; combo de 60 minutos.
- Só oferece horários livres e revalida a vaga dentro de uma transação SQLite ao confirmar.
- Agenda compartilhada entre todos os clientes que conversam com este processo.
- Reservas, etapas da conversa e posição de leitura das mensagens persistem após reiniciar.
- Nome do cliente cadastrado no primeiro atendimento, persistente e separado por chat. O nome é reutilizado automaticamente, pode ser corrigido e não altera reservas já confirmadas.
- Consultas e cancelamentos limitados às reservas do próprio chat. Cancelamento exige confirmação.
- Botões antigos expiram; assuntos fora do escopo recebem fallback e preservam a etapa em andamento.
- `/start`, `/agendar`, `/reservas` e `/cancelar` funcionam como comandos. `/nome Pedro` cadastra ou altera o nome; `/nome` abre a pergunta para correção. Use os botões para escolher dias e horários; não há interpretação geral de linguagem natural nem modelo de IA.

As hipóteses de dias, abertura e duração seguem o protótipo. Endereço: Avenida Paulista, nº -1, fictício. Esse bot não representa agendamentos reais de uma barbearia.

## Armazenamento e execução

`dados/agenda.sqlite` guarda agenda e sessões. Não exclua essa pasta se quiser preservar reservas. A agenda local do HTML antigo é independente e não é importada para o Telegram. Faça backup do banco com o processo parado.

O mesmo banco também guarda o nome cadastrado por chat na tabela de clientes. Ao atualizar, essa tabela é criada automaticamente sem apagar reservas existentes. Reinicie o programa após atualizar os arquivos. Preserve a pasta `dados/` da instalação atual.

Use apenas uma instância desse bot. A inicialização verifica token, identidade do bot e se há webhook ativo; não remove integrações existentes. O modo de recepção é long polling via HTTPS para api.telegram.org. Não precisa abrir portas no computador. Se outro programa/n8n estiver conectado ao bot, encerre essa integração antes de usar este processo.

Um arquivo `dados/processo.lock` impede duas execuções desta pasta. Se o processo cair sem limpeza, confirme que não há outra instância antes de remover esse arquivo e reiniciar.

Não há painel administrativo, notificações de lembrete nem sincronização com Google Agenda. Para atendimento público contínuo, hospede o processo, configure backups, limites contra abuso e monitoramento. Em servidores Linux, use a variável TELEGRAM_BOT_TOKEN em um gerenciador de segredos do provedor: o arquivo protegido do Windows não é usado nesse sistema.

## Teste rápido

Reserve um corte. Em outro chat, verifique que a mesma vaga sumiu e que o outro cliente não vê suas reservas. Teste “quem ganhou o jogo?” no meio da seleção e depois continue pelos botões mais recentes. Consulte `/reservas`, cancele e verifique que a vaga voltou.

Referência da API: https://core.telegram.org/bots/api
