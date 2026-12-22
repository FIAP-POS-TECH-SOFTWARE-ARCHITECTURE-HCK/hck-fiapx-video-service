# 0006 — SNS e SQS com DLQ em toda fila, outbox nos serviços com banco

**Status:** aceita

## Contexto

Os serviços precisam trocar eventos (início, sucesso e falha do processamento; exclusão de conta) sem chamadas síncronas entre si, sem perder mensagens em pico e sem estado a recuperar quando o Lab é reiniciado. O enunciado sugere RabbitMQ, Kafka "ou similar".

## Decisão

- **SNS Standard + SQS Standard**, gerenciados e criados pelo Terraform. Dois tópicos por ambiente: `uploads` (eventos do S3) e `eventos` (eventos de domínio), com fan-out para uma fila por consumidor.
- **Toda fila tem DLQ** (3 ou 5 entregas). A DLQ do processamento é consumida pelo video-service, que marca o vídeo como `FALHOU`/`ESGOTOU_TENTATIVAS` e avisa o usuário; as outras alimentam alerta.
- Assinaturas com `RawMessageDelivery` e `FilterPolicy` pelos atributos `tipo` e `origem`.
- Envelope comum validado por JSON Schema (`eventoId`, `tipo`, `versao`, `ocorridoEm`, `origem`, `correlacaoId`, `payload`).
- **Outbox** no auth e no video: o evento é gravado na mesma transação da mudança e um relay publica depois. O processor, sem banco, publica direto e se apoia na idempotência ([0008](0008-heartbeat-e-idempotencia.md)).

## Alternativas

- **RabbitMQ ou Kafka no EKS:** mais uma peça com estado no cluster, a recriar a cada reset do Lab e a monitorar.
- **SQS FIFO:** ordem garantida, mas com limite de vazão e sem necessidade real, porque a máquina de status tolera eventos fora de ordem.

## Consequências

- Entrega "pelo menos uma vez": todo consumidor é idempotente (`evento_processado` no PostgreSQL, put condicional no DynamoDB).
- Nos serviços com outbox, nenhum evento se perde entre o banco e o SNS.
- A profundidade das filas vira métrica (`fiapx_fila_mensagens`) para o dashboard e os alertas.
- Confirmado no MiniStack: a `FilterPolicy` entrega `VideoFalhou` às duas filas e `ProcessamentoIniciado` só à do video.

## Implementação

- [`hck-fiapx-infra-k8s/mensageria.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/mensageria.tf)
- [`relay-outbox.ts`](../../../src/modules/mensageria/relay-outbox.ts), [`outbox.prisma.ts`](../../../src/modules/mensageria/outbox.prisma.ts), [`processamento-dlq.consumidor.ts`](../../../src/modules/videos/presentation/consumidores/processamento-dlq.consumidor.ts), [`tratar-falha-definitiva.use-case.ts`](../../../src/modules/videos/application/tratar-falha-definitiva.use-case.ts)
- [`contratos/schemas/`](../../../contratos/schemas/)
