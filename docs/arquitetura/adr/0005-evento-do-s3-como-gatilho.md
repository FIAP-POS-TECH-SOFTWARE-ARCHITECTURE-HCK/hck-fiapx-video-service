# 0005 — Evento do S3 como gatilho do processamento

**Status:** aceita

## Contexto

Com o upload direto no S3 ([0004](0004-upload-direto-no-s3.md)), a API não sabe quando o envio termina. Pedir ao navegador para "confirmar o upload" depende de ele voltar: se a pessoa fechar a aba ou perder a rede depois do envio, o vídeo ficaria parado.

## Decisão

A notificação `s3:ObjectCreated:*` do prefixo `uploads/` publica no tópico SNS `hck-fiapx-uploads-<env>`, que entrega a duas filas:

- `hck-fiapx-processamento-<env>`: o trabalho do processor;
- `hck-fiapx-upload-eventos-<env>`: o video-service muda o status para `NA_FILA`.

O arquivo no bucket é a prova de que o upload terminou. Um vídeo registrado e nunca enviado vira `EXPIRADO` depois de 60 minutos (job a cada 5 minutos, uma réplica por vez).

## Alternativas

- **Cliente chama "confirmar upload" e a API publica:** depende do navegador voltar e permite confirmar um upload que não existe.
- **Notificação do S3 direto para uma fila:** um prefixo só aceita um destino, e duas filas precisam do evento.

## Consequências

- O mesmo upload gera uma mensagem em cada fila, e a ordem entre elas não é garantida (o processor pode começar antes do `NA_FILA`); a máquina de status aceita isso.
- Os consumidores descartam o `s3:TestEvent` que o S3 envia ao configurar a notificação e as chaves fora do padrão.
- Um upload que chega depois da expiração tem o objeto apagado pelo video-service, e o processor encerra sem erro quando o objeto não existe mais.
- Confirmado no MiniStack: o POST pré-assinado gera `ObjectCreated:Post` nas duas filas.

## Implementação

- [`upload-eventos.consumidor.ts`](../../../src/modules/videos/presentation/consumidores/upload-eventos.consumidor.ts), [`uploads-do-evento-s3.ts`](../../../src/modules/videos/presentation/consumidores/uploads-do-evento-s3.ts), [`aplicar-evento-upload.use-case.ts`](../../../src/modules/videos/application/aplicar-evento-upload.use-case.ts)
- [`expirar-uploads-pendentes.use-case.ts`](../../../src/modules/videos/application/expirar-uploads-pendentes.use-case.ts)
- notificação do bucket em [`hck-fiapx-infra-k8s/s3.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/s3.tf) e tópico em [`mensageria.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/mensageria.tf)
