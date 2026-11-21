# SalvaCut Gestão

MVP web em React + Vite para uma barbearia, com servidor Node.js e persistência SQLite. Feito para uso local neste estágio.

## Abrir

Requer Node.js 24 ou superior. Na raiz do repositório:

```sh
npm ci
npm run admin:build
npm run admin:start
```

Abra **http://127.0.0.1:3002**. No Windows, após instalar as dependências, também pode abrir `admin/INICIAR.cmd`. Mantenha o servidor ligado. Se o npm não reconhecer o certificado de uma rede corporativa no Windows, use `NODE_OPTIONS=--use-system-ca` no ambiente do processo, mantendo a validação TLS habilitada.

Para desenvolver com recarregamento, mantenha `npm run admin:start` em um terminal e execute `npm run admin:dev` em outro. A interface Vite abre em http://127.0.0.1:5173 e encaminha a API para a porta 3002.

## Funcionalidades

- **Visão geral:** atendimentos do dia, número de clientes, receita realizada no mês, valores previstos e próximo atendimento.
- **Clientes:** busca, cadastro manual, telefone e observações opcionais, origem, histórico de cortes, visitas concluídas e valor total realizado. O mesmo cliente em canais diferentes continua com perfis separados.
- **Agenda:** consulta diária, filtros de status, criação de reserva nos próximos 14 dias, detalhes, conclusão com valor efetivo e observações do corte e cancelamento com confirmação. Cancelamentos do painel não enviam aviso automático ao cliente neste MVP.
- **Faturamento:** período personalizado, receita bruta, ticket médio, serviços, histórico e exportação CSV. Apenas serviços concluídos contam; reservas aparecem como previsão. Não calcula despesas, lucro, impostos nem confirma pagamentos por Pix/cartão. A data usada é a do atendimento.
- **Disponibilidade:** calendário, férias, folgas e bloqueio de intervalos de horas. O período é inclusivo e o intervalo de horas se repete em cada data. Há limite de 367 dias por bloqueio. Remover um bloqueio libera o período respeitando reservas e dias de fechamento.
- **Preços:** corte R$ 50 e barba R$ 40, conforme informado. Combo R$ 90 inicialmente, como soma provisória. Todos são editáveis. A alteração só afeta novas reservas. Reservas anteriores ao painel são importadas com valor zero para não inventar cobranças; confirme o valor real ao concluir.

## Integração com os bots

O painel abre `telegram/dados/agenda.sqlite`, o mesmo banco usado pelo WhatsApp e pelo Telegram. Se usar `SALVACUT_DB_PATH`, configure o mesmo caminho para todos os processos. O servidor carrega a configuração local de `whatsapp/.env`; variáveis do ambiente têm prioridade. Não exponha esse arquivo.

Os bots consultam os bloqueios ao oferecer dias, horários e confirmar reservas. Mesmo uma confirmação de menu antigo passa por uma nova verificação transacional. Um bloqueio que atinja uma reserva agendada é recusado e mostra os conflitos; as reservas precisam ser resolvidas antes. Não cancela clientes silenciosamente. As novas tabelas são criadas sem remover os dados existentes. Reinicie os bots após atualizar o código.

O painel atualiza a cada 15 segundos e imediatamente após alterações. O bot consulta o banco em cada interação. Os dias de atendimento continuam terça a sábado, 10h–22h, e o fuso é São Paulo. Essas regras são as hipóteses do protótipo.

O bloqueio de envio da conta Meta (`131031`) é externo ao painel e continua exigindo resolução junto à Meta; o painel não desbloqueia a conta.

## Demonstração

O seletor no topo alterna entre **Agenda do bot** e **Demonstração**. O banco fictício fica em `admin/dados/demo.sqlite`. Ele é independente da agenda real e permite testar clientes, cortes e férias sem alterar dados dos bots. Os nomes e valores históricos da demonstração são fictícios.

## Limites deste MVP

Uma barbearia, um profissional, uso local, sem login ou múltiplos perfis de acesso. A porta 3002 aceita apenas conexões locais; não exponha esse painel por túnel. Para acesso do cliente pela internet, a próxima etapa inclui autenticação, HTTPS, autorização, backups e hospedagem com disco persistente. Não há coleta de dados de pagamento.

Os bancos, credenciais e arquivos gerados não são enviados ao GitHub. Para fazer backup enquanto o sistema estiver em uso, use uma operação de backup SQLite que inclua o estado WAL; não copie somente o arquivo principal aberto.

## Verificação

`npm test` inclui testes de persistência entre conexões, bloqueios parciais, conflito com reservas existentes, confirmação antiga do bot, conclusão financeira, preços históricos e isolamento da demonstração. `npm run admin:build` verifica o empacotamento da interface.
