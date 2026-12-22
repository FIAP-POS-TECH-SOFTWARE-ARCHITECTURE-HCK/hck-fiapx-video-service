# 0013 — LGPD: dados mínimos e retenção curta

**Status:** aceita

## Contexto

O sistema guarda nome, e-mail e senha, e os vídeos enviados podem mostrar pessoas: são dados pessoais. A LGPD pede finalidade, necessidade, segurança e atendimento aos direitos do titular.

## Decisão

- Coletar só nome, e-mail, senha (guardada como hash argon2id) e o vídeo.
- Vídeos e zips acessíveis só pelo dono: chave do S3 por `usuarioId`, bucket privado e URLs pré-assinadas curtas.
- Retenção: o original é apagado ao fim do processamento (lifecycle de 2 dias para o que sobrar), o zip dura 7 dias, o histórico de notificação 30 dias (sem e-mail nem nome) e o upload não enviado expira em 60 minutos.
- A exclusão de conta (`DELETE /api/auth/me`) publica `UsuarioExcluido`, e o video-service apaga registros, originais, zips e cache.
- Logs sem e-mail nem nome; access log do gateway sem IP nem cabeçalhos.

## Alternativas

- **Guardar tudo para sempre:** mais simples, mas contraria a necessidade e aumenta o impacto de um vazamento.

## Consequências

- A pessoa precisa baixar o zip em até 7 dias.
- Cada controle tem evidência no código, documentada em [seguranca-e-lgpd.md](../seguranca-e-lgpd.md) e revisada contra o OWASP em [revisao-owasp.md](../revisao-owasp.md).

## Implementação

- [`excluir-dados-usuario.use-case.ts`](../../../src/modules/videos/application/excluir-dados-usuario.use-case.ts)
- lifecycle em [`hck-fiapx-infra-k8s/s3.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/s3.tf); TTL em [`hck-fiapx-infra-db/dynamodb.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/dynamodb.tf)
- [`src/common/logging/logger.module.ts`](../../../src/common/logging/logger.module.ts) (campos pessoais redigidos)
