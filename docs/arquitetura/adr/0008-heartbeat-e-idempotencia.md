# 0008 — Heartbeat de visibilidade e idempotência

**Status:** aceita

## Contexto

Um vídeo de até 30 minutos pode levar mais que qualquer visibility timeout fixo razoável. Se a mensagem volta à fila no meio do trabalho, outro pod processa o mesmo vídeo. E a SQS Standard entrega pelo menos uma vez, então reentregas acontecem de qualquer jeito.

## Decisão

- **Heartbeat:** visibilidade inicial de 300 s e, enquanto o vídeo é processado, `ChangeMessageVisibility` de 300 s a cada 60 s. Um pod que morre para de estender e a mensagem volta para outro.
- **Erros:** os permanentes (`FORMATO_INVALIDO`, `SEM_FRAMES`, `ERRO_FFMPEG`, `VIDEO_MUITO_LONGO`) publicam `VideoFalhou` e apagam a mensagem; os transitórios devolvem a mensagem em 30 s, e na terceira entrega ela vai para a DLQ.
- **Idempotência no processor:** o zip é gravado por upload multipart (nunca fica visível pela metade) com a metadata `quantidade-frames`. Se o zip completo já existe, o processor não reprocessa e só republica `VideoProcessado`. Os ids de `VideoProcessado` e `VideoFalhou` são UUID v5 de `videoId + tipo`, então a republicação sai com o mesmo `eventoId`.
- **Idempotência nos consumidores:** o video-service grava a chave do evento (`eventoId`, `s3:<chave>:<eTag>` ou `dlq:<chave>:<eTag>`) em `evento_processado` na mesma transação da mudança de status, com a linha do vídeo travada; o notification reserva o `eventoId` com put condicional no DynamoDB.

## Alternativas

- **Visibility fixa enorme (por exemplo, 1 h):** um pod que morre deixa o vídeo parado por uma hora.
- **Deduplicação da SQS FIFO:** vale por 5 minutos e não cobre o reprocessamento depois de uma queda.

## Consequências

- Reentregas não duplicam zip, status nem e-mail.
- Falha permanente não fica em loop; falha transitória repetida termina em `FALHOU`, com aviso ao usuário.
- No `SIGTERM`, o worker para de buscar mensagens e espera o vídeo atual; se não der tempo, devolve a mensagem na hora.

## Implementação

- [`hck-fiapx-processor/src/processamento/heartbeat-visibilidade.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/src/processamento/heartbeat-visibilidade.ts), [`processar-video.use-case.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/src/processamento/processar-video.use-case.ts), [`erros-processamento.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/src/processamento/erros-processamento.ts), [`mensageria/id-evento.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/src/mensageria/id-evento.ts)
- [`aplicar-evento-processamento.use-case.ts`](../../../src/modules/videos/application/aplicar-evento-processamento.use-case.ts), [`transicoes.ts`](../../../src/modules/videos/domain/transicoes.ts)
- [`hck-fiapx-notification-service/src/notificacoes/infrastructure/registro.dynamodb.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service/blob/main/src/notificacoes/infrastructure/registro.dynamodb.ts)
