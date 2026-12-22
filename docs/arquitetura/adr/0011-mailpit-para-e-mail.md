# 0011 — Mailpit para o e-mail

**Status:** aceita

## Contexto

O sistema precisa avisar o usuário quando um vídeo falha. O SES costuma vir bloqueado (sandbox) no Academy, e a regra do projeto é não abrir conta externa nova (SendGrid, Mailtrap). Na demonstração, o e-mail precisa aparecer.

## Decisão

- E-mail por SMTP para o **Mailpit**, instalado no cluster em cada namespace (`hck-fiapx-mailpit`, SMTP 1025, interface 8025 por port-forward).
- O notification-service envia em `VideoFalhou` (sempre, com o motivo) e em `VideoProcessado` quando `NOTIFICAR_SUCESSO=true` (ligado nos manifestos).
- Template em português, em texto e HTML, com todo valor vindo do evento escapado e link para a página "Meus vídeos".

## Alternativas

- **SES:** bloqueado ou em sandbox no Academy.
- **MailHog:** sem manutenção; o Mailpit é substituto direto, com interface e API.

## Consequências

- Nenhum e-mail sai para a internet: o Mailpit é a caixa de teste. Trocar por um SMTP real é só configuração (`SMTP_HOST`, `SMTP_PORT`, `EMAIL_REMETENTE`).
- Uma falha de SMTP reentrega a mensagem, e depois de 3 tentativas ela vai para a DLQ.
- O e2e local confere o e-mail de falha pela API do Mailpit.

## Implementação

- [`hck-fiapx-infra-k8s/mailpit.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/mailpit.tf)
- [`hck-fiapx-notification-service/src/notificacoes/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service/tree/main/src/notificacoes): [`enviador.smtp.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service/blob/main/src/notificacoes/infrastructure/enviador.smtp.ts), [`templates/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service/tree/main/src/notificacoes/templates)
