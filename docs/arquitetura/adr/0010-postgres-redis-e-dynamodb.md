# 0010 — PostgreSQL, Redis e DynamoDB

**Status:** aceita. Redis no cluster por padrão; o ElastiCache depende de liberação no Lab.

## Contexto

Usuários e vídeos são relacionais e precisam de transação (mudança de status, outbox e registro do evento juntos). A listagem de status é chamada a cada 5 s por cada tela aberta. O notification acessa só por chave (`eventoId`, `usuarioId`). O crédito do Lab é limitado.

## Decisão

- **RDS PostgreSQL 17** (`hck-fiapx-db`, `db.t3.micro`, privado) com **um banco e um usuário por serviço e ambiente** (`fiapx_auth_<env>`, `fiapx_video_<env>`), cada usuário dono só do próprio banco. Os bancos são criados por um Job no cluster (o RDS não é acessível de fora da VPC) e as tabelas pelas migrations Prisma de cada serviço.
- **Redis** como cache da listagem (30 s por página, invalidado a cada mudança de status com `SCAN`). O cache é otimização: com o Redis fora, a listagem lê do banco. Roda **no cluster** por padrão (`redis_modo = "cluster"`); `redis_modo = "elasticache"` cria um ElastiCache compartilhado (banco 0 em homolog e 1 em prod).
- **DynamoDB** `hck-fiapx-notificacoes-<env>` (on-demand, TTL) para a reserva idempotente e o histórico de notificações.

## Alternativas

- **Um RDS por serviço:** isolamento maior, pelo dobro do custo no Lab.
- **Redis como fonte da verdade do status:** perderia dados num reinício e não daria transação com o outbox.
- **Notificações no PostgreSQL:** funcionaria, mas o acesso é só por chave e o DynamoDB dá put condicional e TTL sem administração.

## Consequências

- Um serviço não lê o banco do outro: `test/verificar-isolamento.sh` confere o `permission denied for database`.
- A senha de cada banco e a chave JWT ficam no state do Terraform, num bucket privado, criptografado e versionado: risco aceito para não haver passo manual a cada conta nova.
- O plano original previa ElastiCache. O padrão ficou no cluster porque o ElastiCache não está confirmado no Lab, e a troca é uma variável.

## Implementação

- [`hck-fiapx-infra-db/rds.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/rds.tf), [`bootstrap.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/bootstrap.tf), [`sql/bootstrap.sql.tftpl`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/sql/bootstrap.sql.tftpl), [`redis.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/redis.tf), [`dynamodb.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/dynamodb.tf)
- [`prisma/schema.prisma`](../../../prisma/schema.prisma), [`db/schema.sql`](../../../db/schema.sql), [`cache-listagem.redis.ts`](../../../src/modules/videos/infrastructure/cache-listagem.redis.ts)
