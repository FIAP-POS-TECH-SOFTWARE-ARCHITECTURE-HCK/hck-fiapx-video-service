# 0004 — Upload direto no S3 por POST pré-assinado

**Status:** aceita

## Contexto

Vídeos chegam a 500 MB. O API Gateway HTTP API limita o payload (10 MB) e o tempo da requisição, e um arquivo passando pelos pods de API ocuparia memória e banda justamente no pico. O tamanho máximo precisa ser imposto do lado do servidor, não só no navegador.

## Decisão

`POST /api/videos` recebe só o nome, o tamanho e o tipo do arquivo, cria o registro em `AGUARDANDO_UPLOAD` e devolve um **POST pré-assinado** do S3 (`createPresignedPost`), válido por 15 minutos, com:

- chave fixa `uploads/<usuarioId>/<videoId>.<ext>` (só UUIDs; o nome original fica no banco);
- condição `content-length-range` de 1 byte a `TAMANHO_MAXIMO_BYTES` (500 MB);
- `Content-Type` com prefixo `video/`;
- metadata fixada (`correlacao-id`, `nome-arquivo`, `email`, `nome`), lida depois pelo processor.

O navegador envia o arquivo direto ao bucket. O download do zip usa um GET pré-assinado de 5 minutos.

## Alternativas

- **Multipart passando pelo gateway e pelo pod:** esbarra no limite de 10 MB e consome os recursos da API.
- **PUT pré-assinado:** não permite impor tamanho máximo, então um cliente poderia enviar qualquer volume.

## Consequências

- A API faz uma escrita no banco por vídeo e nenhum byte do vídeo passa por ela.
- O bucket precisa de CORS para a origem da página (`POST` e `GET`).
- Alterar qualquer campo do formulário invalida a assinatura (o S3 responde 403); um teste de integração cobre o formulário adulterado.
- A collection de API não cobre o envio ao S3 (é multipart com campos dinâmicos): a web e o script de carga fazem esse passo.

## Implementação

- [`registrar-video.use-case.ts`](../../../src/modules/videos/application/registrar-video.use-case.ts), [`armazenamento.s3.ts`](../../../src/modules/videos/infrastructure/armazenamento.s3.ts)
- [`test/integracao/armazenamento.s3.int-spec.ts`](../../../test/integracao/armazenamento.s3.int-spec.ts)
- [`hck-fiapx-web/app/composables/uploadS3.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/app/composables/uploadS3.ts)
- CORS do bucket em [`hck-fiapx-infra-k8s/s3.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/s3.tf)
