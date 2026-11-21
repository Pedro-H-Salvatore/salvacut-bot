# SalvaCut — WhatsApp Cloud API

Integração oficial com a Meta. Reutiliza o atendimento do Telegram: cadastro persistente do nome, horários disponíveis, confirmação, cancelamento e respostas para assuntos fora do escopo. Os menus usam opções numeradas.

## Executar

1. Instale Node.js 24 ou superior. Não requer pacotes externos.
2. Copie `.env.example` para `.env` nesta pasta e preencha os campos obrigatórios. O token de acesso, a chave secreta do app e o token de verificação são valores diferentes.
3. Execute `npm run start:whatsapp` na raiz do projeto ou abra `INICIAR.cmd`.
4. Disponibilize a porta 3001 por HTTPS com certificado válido. Para teste local, um túnel temporário pode encaminhar para `http://127.0.0.1:3001`.
5. No painel Meta, configure a URL de retorno `https://SEU-ENDERECO/webhook/whatsapp` e o token de verificação igual a `WHATSAPP_VERIFY_TOKEN`. Assine o campo `messages` da conta WhatsApp vinculada ao app.
6. Cadastre e verifique seu celular como destinatário autorizado do número de teste no painel Meta. Envie a mensagem de teste pelo painel, responda pelo celular e converse com o bot.

O token temporário da Meta expira. Para uso contínuo, configure uma credencial apropriada para produção e mantenha o servidor disponível. Trocar o arquivo `.env` requer reiniciar o processo.

## Agenda e funcionamento

Por padrão, usa `telegram/dados/agenda.sqlite`, a mesma agenda do Telegram. Os processos podem funcionar juntos; a confirmação revalida disponibilidade em uma transação. Clientes têm perfis separados por canal. Para escolher outro banco, use `SALVACUT_DB_PATH`.

Eventos recebidos são verificados com HMAC usando `WHATSAPP_APP_SECRET`. IDs recebidos ficam registrados para evitar processamento duplicado. Estado, reserva e resposta pendente são gravados juntos; a fila de envio persiste após reinício e tenta novamente falhas temporárias. A janela de resposta é de 24 horas desde a mensagem recebida. Uma falha de rede após a Meta aceitar um envio pode causar repetição da resposta ao tentar novamente.

Execute uma instância do servidor WhatsApp por banco. A fila marca respostas aceitas pela API como enviadas; isso não comprova entrega ao celular. Consulte também o painel Meta para falhas de entrega.

O computador e os processos precisam permanecer ligados durante testes locais. Um túnel temporário pode mudar de endereço ao reiniciar; nesse caso, atualize a URL no painel Meta. Para produção, use hospedagem com HTTPS e armazenamento persistente.

Arquivos `.env` e a pasta `dados` são ignorados pelo Git. Não os inclua em arquivos compartilhados.
