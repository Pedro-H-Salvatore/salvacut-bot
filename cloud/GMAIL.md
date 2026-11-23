# Avisos de agendamento pelo Gmail

O iCloud foi adiado a pedido do proprietário e não é acessado por esta implementação.

## Preparar a conta de envio

1. Escolha a conta Gmail do responsável pelos avisos. Para testes, use uma conta autorizada pelo proprietário.
2. Ative a verificação em duas etapas e gere uma **senha de app**: https://support.google.com/accounts/answer/185833 . Algumas contas não oferecem esse recurso; nesse caso, será necessário configurar OAuth.
3. Preencha o arquivo ignorado `cloud/.env.integrations`:
   - `GMAIL_USER`: conta que enviará as mensagens.
   - `GMAIL_APP_PASSWORD`: senha de app do Google, nunca a senha normal da conta.
   - `NOTIFICATION_EMAIL`: endereço do barbeiro que receberá os avisos.
   - Mantenha `INTEGRATIONS_ENABLED=0` durante a preparação.
4. Os campos `ICLOUD_*` podem ficar vazios e não são utilizados. São apenas uma reserva para uma futura integração com a conta do cliente.
5. Execute `node --use-system-ca cloud/check-gmail.cjs`. Esse comando testa a autenticação SMTP, sem enviar e-mail.

Na Vercel, configure as mesmas variáveis como segredos do servidor. Não use prefixo VITE e não publique o arquivo preenchido. A ativação requer novo deploy com `INTEGRATIONS_ENABLED=1` após os testes e a aprovação do proprietário.

## Fases atendidas

- `pending_approval`: aviso de nova solicitação, aguardando aprovação pelo painel.
- `scheduled` com sinal verificado: aviso de cliente confirmado, sinal recebido e restante a pagar. O registro de pagamento precisa existir em `appointment_approvals` e ter estado `paid` ou `approved`.

**O fluxo de aprovação e sinal ainda não foi publicado.** Ele continua dependendo da definição da integração bancária. O módulo de e-mail já possui os gatilhos preparados para essas fases, mas não inventa confirmação de pagamento nem envia avisos de “sinal recebido” para as reservas do fluxo antigo. Conectar o Gmail, sozinho, não implementa a cobrança Pix.

## Persistência e entrega

A fila `mail_outbox` é persistida no mesmo estado PostgreSQL do agendamento. Uma chave por reserva e fase evita criar repetidamente o mesmo aviso. A mensagem só é enviada depois do commit da alteração. Workers usam uma concessão temporária para evitar processamento simultâneo da mesma linha.

Falhas de SMTP são registradas sem credenciais ou mensagens brutas do provedor. Novos eventos, alterações pelo painel e o cron diário tentam processar a fila. Como o cron do plano atual é diário, uma falha sem novos eventos pode aguardar até a próxima execução; este MVP não garante retentativas em tempo real. Uma queda depois de o Gmail aceitar a mensagem pode resultar em repetição na próxima tentativa. “Enviado” significa aceito pelo servidor SMTP, não leitura confirmada pelo barbeiro.

Não são enviados avisos da demonstração. Os e-mails vão somente ao destinatário definido no servidor. Não há um endpoint público para enviar mensagens arbitrárias.
