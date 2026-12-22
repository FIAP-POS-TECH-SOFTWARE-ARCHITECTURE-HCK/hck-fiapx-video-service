# 0001 — AWS Academy com EKS, desenvolvimento local com MiniStack

**Status:** aceita

## Contexto

O sistema precisa mostrar escala real (vários vídeos ao mesmo tempo, workers subindo com a fila) e rodar numa nuvem sem custo para o grupo. A conta disponível é a do AWS Academy (Learner Lab): só a role `LabRole`, sem criação de roles IAM, credenciais que expiram a cada sessão e crédito limitado. A plataforma, os scripts e o aprendizado da fase anterior já eram EKS.

## Decisão

- Rodar na AWS Academy, região `us-east-1`, num cluster EKS próprio (`hck-fiapx-eks`) com namespaces `homolog` e `prod`.
- Desenvolver e testar 100% local: Docker Compose com PostgreSQL, Redis, Mailpit e **MiniStack** (emulador de S3, SNS, SQS e DynamoDB). O Terraform, os manifestos e os CDs ficam prontos para a AWS.
- Os passos que tocam a AWS (CD, `terraform apply`) ficam atrás da variável da organização `AWS_HABILITADO`.

## Alternativas

- **Só local** (Compose ou Kubernetes local): não mostra escala real nem os serviços gerenciados.
- **Validar tudo na nuvem desde o começo:** gasta crédito e depende de sessões do Lab que expiram.

## Consequências

- Os pods usam a credencial da `LabRole` pelo IMDS do node (hop limit 2), porque o Academy não deixa criar roles para IRSA.
- Incertezas de nuvem (authorizer JWT, ElastiCache, KEDA com a credencial do node) só se confirmam quando o ambiente sobe; cada uma tem fallback definido ([0007](0007-escala-do-processor-pelo-keda.md), [0009](0009-jwt-rs256-com-jwks.md), [0010](0010-postgres-redis-e-dynamodb.md)).
- Os testes de integração rodam no CI do GitHub com Testcontainers e MiniStack, sem AWS.

## Implementação

- [`hck-fiapx-infra-k8s/eks.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/eks.tf), [`network.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/network.tf)
- [`docker-compose.dev.yml`](../../../docker-compose.dev.yml), [`scripts/aws-local.sh`](../../../scripts/aws-local.sh), [`test/helpers/ministack.ts`](../../../test/helpers/ministack.ts)
