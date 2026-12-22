# FIAP X — Visão geral da arquitetura

O FIAP X recebe vídeos, extrai um frame por segundo de cada um e entrega um `.zip` com as imagens. O usuário faz login, envia vários vídeos de uma vez, acompanha o status de cada um, baixa o zip quando fica pronto e recebe e-mail quando algo dá errado.

O sistema roda na AWS (Academy, `us-east-1`): quatro serviços NestJS e uma página Nuxt num cluster EKS, com S3, SNS/SQS, RDS PostgreSQL, Redis e DynamoDB. O processamento acontece fora de qualquer requisição HTTP, em workers que escalam pelo tamanho da fila.

![Containers do FIAP X](diagramas/containers.svg)

Fonte: [diagramas/containers.mmd](diagramas/containers.mmd) (o `.svg` é gerado dela; ver [Diagramas](#diagramas)).

Documentos desta pasta:

| Documento | Conteúdo |
| --- | --- |
| [antes-e-depois.md](antes-e-depois.md) | o que mudou em relação ao projeto base e por quê |
| [adr/](adr/) | as decisões de arquitetura, uma por arquivo |
| [seguranca-e-lgpd.md](seguranca-e-lgpd.md) | dados pessoais, retenção e direitos do titular |
| [revisao-owasp.md](revisao-owasp.md) | superfícies do sistema contra o OWASP Top 10 |
| [diagramas/](diagramas/) | contexto, containers, fluxos e estados (Mermaid + SVG) |

Base dos links para os outros repositórios: `https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK`, branch `main`.

## 1. O problema

O ponto de partida é um protótipo: um único `main.go` (Go + Gin) que recebe o vídeo por upload multipart, roda o ffmpeg **dentro da requisição**, grava o zip no disco do container e lista na tela os zips de todo mundo. Não tem login, testes, persistência nem forma de escalar. Um vídeo grande trava a requisição, dois usuários simultâneos disputam a mesma máquina e um reinício do container apaga tudo.

O pedido era manter a regra de negócio (1 frame por segundo, PNG, zip) e resolver o resto: vários vídeos ao mesmo tempo, nada perdido em pico, acesso por usuário e senha, status por usuário e aviso de erro. A comparação ponto a ponto está em [antes-e-depois.md](antes-e-depois.md).

![Contexto do FIAP X](diagramas/contexto.svg)

## 2. Requisitos e como foram atendidos

| Requisito | Como o sistema atende | Onde está |
| --- | --- | --- |
| **RF1** processar mais de um vídeo ao mesmo tempo | Cada pod do processor trata um vídeo por vez, e o KEDA sobe um pod por mensagem na fila (até 5 em homolog e 10 em prod); o cluster-autoscaler adiciona nodes quando os pods não cabem | [ScaledObject do processor](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/k8s/base/scaledobject.yaml), [ADR 0007](adr/0007-escala-do-processor-pelo-keda.md) |
| **RF2** em pico, não perder requisição | O vídeo vai direto ao S3; o evento do upload fica na SQS (retenção de 4 dias) até um pod pegar; falha transitória reentrega e, depois de 3 tentativas, vai para a DLQ, que marca o vídeo como falho e avisa o usuário | [seção 5](#5-escalabilidade-e-não-perder-em-pico), [ADR 0004](adr/0004-upload-direto-no-s3.md), [ADR 0006](adr/0006-sns-e-sqs-com-dlq.md), [ADR 0008](adr/0008-heartbeat-e-idempotencia.md) |
| **RF3** protegido por usuário e senha | auth-service com cadastro, login (argon2id, limite de 5 tentativas por minuto) e JWT RS256; o gateway valida o token em `/api/videos` e o video-service valida de novo | [auth.controller.ts](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/src/modules/usuarios/presentation/auth.controller.ts), [conta.feature](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/test/bdd/features/conta.feature), [ADR 0009](adr/0009-jwt-rs256-com-jwks.md) |
| **RF4** listagem de status dos vídeos do usuário | `GET /api/videos` filtrado pelo `sub` do token, com cache Redis de 30 s; a tela "Meus vídeos" atualiza a cada 5 s | [listar-videos.use-case.ts](../../src/modules/videos/application/listar-videos.use-case.ts), [cache-listagem.redis.ts](../../src/modules/videos/infrastructure/cache-listagem.redis.ts), [videos.vue](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/app/pages/videos.vue) |
| **RF5** notificar o usuário em caso de erro | `VideoFalhou` chega ao notification-service, que envia e-mail pelo Mailpit com o motivo; o mesmo vale para o zip pronto (`NOTIFICAR_SUCESSO`) | [enviar-notificacao.use-case.ts](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service/blob/main/src/notificacoes/enviar-notificacao.use-case.ts), [notificacao.feature](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service/blob/main/test/bdd/features/notificacao.feature), [ADR 0011](adr/0011-mailpit-para-e-mail.md) |
| **RT1** persistir os dados | RDS PostgreSQL (usuários, vídeos, outbox), DynamoDB (notificações), S3 (vídeos e zips) | [seção 6](#6-dados-e-persistência), [ADR 0010](adr/0010-postgres-redis-e-dynamodb.md) |
| **RT2** arquitetura escalável | Serviços sem estado no EKS com HPA; processor pelo KEDA; filas desacoplam produtores e consumidores | [seção 5](#5-escalabilidade-e-não-perder-em-pico) |
| **RT3** versionado no GitHub | Organização `FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK`, 8 repositórios, `main` protegida (PR com aprovação e CI verde) | [perfil da organização](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK) |
| **RT4** testes que garantam qualidade | Unitários, BDD (`jest-cucumber`), integração com Testcontainers e MiniStack, e2e com Playwright; cobertura mínima de 80% (linhas e branches) e quality gate do SonarQube | [ciclo-video.feature](../../test/bdd/features/ciclo-video.feature), [processamento.feature](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/test/bdd/features/processamento.feature), [fluxo-principal.spec.ts](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/e2e/fluxo-principal.spec.ts) |
| **RT5** CI/CD | CI em todo PR (lint, testes, integração, Sonar, contrato, build e segurança); CD por ambiente (`develop` → homolog, `main` → prod) | [seção 10](#10-cicd) |

## 3. Containers

O diagrama do começo desta página mostra as peças. Resumo de cada uma:

| Container | Responsabilidade | Dados | Escala |
| --- | --- | --- | --- |
| [`hck-fiapx-web`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web) | Páginas (cadastro, login, "Meus vídeos", conta) em Nuxt SSR; BFF em `/bff/*` guarda o JWT em cookie `httpOnly` e chama auth e video por dentro do cluster | — | HPA 2 a 4 |
| [`hck-fiapx-auth-service`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service) | Cadastro, login, JWT RS256, JWKS, exclusão de conta (`UsuarioExcluido`) | PostgreSQL `fiapx_auth_<env>` | HPA 2 a 4 |
| [`hck-fiapx-video-service`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service) | Registro do vídeo e POST pré-assinado, máquina de status, listagem, link do zip, exclusão, DLQ do processamento, expiração de uploads | PostgreSQL `fiapx_video_<env>`, Redis | HPA 2 a 6 |
| [`hck-fiapx-processor`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor) | Worker sem HTTP público: baixa o vídeo, roda ffprobe e ffmpeg, grava o zip e publica o resultado | S3 | KEDA 0 a 5 (homolog), 1 a 10 (prod) |
| [`hck-fiapx-notification-service`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service) | E-mail de falha e de zip pronto, idempotente por `eventoId` | DynamoDB `hck-fiapx-notificacoes-<env>` | 1 (homolog), 2 (prod) |
| API Gateway HTTP API `hck-fiapx-api-<env>` | Borda única: rotas, JWT authorizer, throttling, access log | — | gerenciado |

A borda e a plataforma (VPC, EKS, ECR, S3, SNS/SQS, add-ons) estão no [`hck-fiapx-infra-k8s`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s); RDS, Redis e DynamoDB, no [`hck-fiapx-infra-db`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db).

## 4. Fluxo

O caminho feliz, do registro do vídeo ao download do zip:

![Fluxo feliz](diagramas/fluxo-feliz.svg)

Pontos que o diagrama mostra:

- O arquivo **nunca passa pelo gateway nem pelos pods de API**: o navegador envia direto ao S3 com o POST pré-assinado, que fixa chave, tamanho máximo (500 MB) e `Content-Type`.
- O gatilho do processamento é o **evento do S3**, não uma chamada do navegador. Se a pessoa fechar a aba depois do upload, o vídeo é processado do mesmo jeito.
- O S3 publica num tópico SNS porque duas filas precisam do evento: a do processor (trabalho) e a do video-service (status `NA_FILA`).
- Os eventos podem chegar fora de ordem (`VideoProcessado` antes de `ProcessamentoIniciado`); a máquina de status aceita isso e ignora o atrasado.

E as duas falhas tratadas: arquivo que não é vídeo (erro permanente, sem nova tentativa) e erro de infraestrutura repetido (três tentativas e DLQ):

![Fluxo de falha](diagramas/fluxo-falha.svg)

Os estados do vídeo, com o video-service como dono da máquina de status ([transicoes.ts](../../src/modules/videos/domain/transicoes.ts)):

![Estados do vídeo](diagramas/estados-video.svg)

## 5. Escalabilidade e "não perder em pico"

Num pico, cada etapa absorve a carga sem depender da seguinte:

1. **Upload:** vai direto ao S3, que aguenta qualquer volume de envios simultâneos. A API só registra o vídeo e assina o formulário (uma escrita no banco e nenhum byte do vídeo), com throttling no gateway (20 req/s, burst 40, em `POST /api/videos`).
2. **Fila:** cada upload vira uma mensagem na SQS `hck-fiapx-processamento-<env>`, retida por até 4 dias. Se o processor estiver parado ou sobrecarregado, as mensagens esperam: nada é descartado.
3. **Processamento:** o KEDA lê a profundidade da fila a cada 15 s e mantém um pod por mensagem (`queueLength: 1`), até o máximo do ambiente. Pods que não cabem nos nodes ficam pendentes e o cluster-autoscaler sobe nodes (2 a 5 `t3.large`). Cada pod tem requests e limites de CPU, memória e disco, então um vídeo pesado não derruba os outros.
4. **Vídeo longo:** enquanto o ffmpeg roda, o processor estende a visibilidade da mensagem em 300 s a cada 60 s. A mensagem não volta à fila no meio do trabalho, e um pod que morre deixa de estender, então outra réplica assume.
5. **Falhas:** erro transitório devolve a mensagem em 30 s; na terceira entrega ela vai para a DLQ, e o video-service marca o vídeo como `FALHOU` (`ESGOTOU_TENTATIVAS`) e avisa o usuário. Reentregas não duplicam trabalho: o zip completo é reconhecido pela metadata e os eventos têm id determinístico ([ADR 0008](adr/0008-heartbeat-e-idempotencia.md)).
6. **APIs:** auth, video e web não guardam estado no pod e escalam por CPU (HPA). A listagem, chamada a cada 5 s por cada tela aberta, sai do Redis; se o Redis cair, ela lê do banco.

O teste de carga ([scripts/carga/](../../scripts/carga/)) envia N vídeos de uma vez com k6 e espera todos chegarem a `CONCLUIDO`. No dashboard "Processamento de vídeos" do Grafana, o painel "Fila de processamento × pods do processor" mostra a fila subindo, os pods acompanhando e os dois voltando a zero.

## 6. Dados e persistência

| Onde | O que guarda | Quem acessa |
| --- | --- | --- |
| RDS PostgreSQL 17 `hck-fiapx-db`, banco `fiapx_auth_<env>` | usuários (nome, e-mail, hash argon2id), outbox, eventos processados | só o auth-service (usuário próprio, sem acesso aos outros bancos) |
| RDS, banco `fiapx_video_<env>` | vídeos, status, erro, tentativas, outbox, eventos processados | só o video-service |
| Redis (no cluster por padrão; ElastiCache como opção) | cache da listagem por usuário, 30 s | video-service |
| DynamoDB `hck-fiapx-notificacoes-<env>` | reserva idempotente por `eventoId` e histórico de envios (sem e-mail nem nome), TTL de 30 dias | notification-service |
| S3 `hck-fiapx-videos-<env>-<conta>` | `uploads/<usuarioId>/<videoId>.<ext>` (apagado ao fim do processamento; lifecycle de 2 dias) e `zips/<usuarioId>/<videoId>.zip` (7 dias) | video (assina URLs, apaga), processor (lê e grava) |

Um RDS com um banco e um usuário por serviço e ambiente economiza crédito do Lab sem que um serviço leia o banco do outro ([ADR 0010](adr/0010-postgres-redis-e-dynamodb.md)). As tabelas são criadas pelas migrations Prisma de cada serviço; o `db/schema.sql` ao lado é gerado delas.

## 7. Mensageria

Toda fila é SQS Standard com DLQ; toda assinatura usa `RawMessageDelivery`. Os eventos de domínio seguem um envelope comum (`eventoId`, `tipo`, `versao`, `ocorridoEm`, `origem`, `correlacaoId`, `payload`), validado por JSON Schema em [`contratos/`](../../contratos/) (cópia idêntica em cada serviço, conferida no CI).

| Recurso | Tipo | Configuração | Publica | Consome |
| --- | --- | --- | --- | --- |
| `hck-fiapx-uploads-<env>` | SNS | destino do `ObjectCreated` de `uploads/` | S3 | as duas filas abaixo |
| `hck-fiapx-processamento-<env>` | SQS | visibilidade 300 s (com heartbeat), retenção 4 dias, 3 entregas → DLQ | SNS uploads | processor |
| `hck-fiapx-processamento-<env>-dlq` | SQS | retenção 14 dias | redrive | video-service (marca `FALHOU` e publica `VideoFalhou`) |
| `hck-fiapx-upload-eventos-<env>` (+ `-dlq`) | SQS | visibilidade 60 s, 5 entregas → DLQ | SNS uploads | video-service (`NA_FILA`) |
| `hck-fiapx-eventos-<env>` | SNS | atributos `tipo` e `origem` para filtro | processor, auth, video | as duas filas abaixo |
| `hck-fiapx-video-eventos-<env>` (+ `-dlq`) | SQS | filtro `ProcessamentoIniciado`, `VideoProcessado`, `VideoFalhou`, `UsuarioExcluido` de `processor` e `auth` | SNS eventos | video-service |
| `hck-fiapx-notificacao-<env>` (+ `-dlq`) | SQS | filtro `VideoFalhou`, `VideoProcessado`; 3 entregas → DLQ | SNS eventos | notification-service |

auth e video publicam pelo **outbox** (evento gravado na mesma transação da mudança, enviado depois por um relay), então um evento nunca se perde entre o banco e o SNS. O processor não tem banco e publica direto; se cair entre gravar o zip e publicar, a reentrega acha o zip pronto e só republica. Detalhes em [ADR 0006](adr/0006-sns-e-sqs-com-dlq.md).

## 8. Segurança e LGPD

Tratados em documentos próprios:

- [seguranca-e-lgpd.md](seguranca-e-lgpd.md): dados pessoais coletados, princípios do art. 6º com evidência no código, ciclo de vida e retenção, direitos do titular;
- [revisao-owasp.md](revisao-owasp.md): cada superfície (gateway, APIs, BFF, S3, filas) contra o OWASP Top 10.

Resumo: login por senha com argon2id e limite de tentativas; JWT RS256 de 1 h; vídeos e zips em bucket privado, por `usuarioId`, acessíveis só por URL pré-assinada curta (15 min para enviar, 5 min para baixar); token da web em cookie `httpOnly`; logs sem e-mail nem nome; exclusão de conta apaga tudo; check de segurança (`npm audit` e Trivy) em todo PR.

## 9. Observabilidade

- **Métricas:** cada serviço expõe `/metrics` (`prom-client`), coletado pelo Prometheus (`kube-prometheus-stack`) via `ServiceMonitor`. Além das métricas HTTP e do Node: transições e vídeos por status (video), duração, frames e resultado do processamento (processor), notificações (notification) e profundidade das 8 filas (`fiapx_fila_mensagens`, lida pelo video-service).
- **Dashboard** "Processamento de vídeos" (Grafana): fila × pods do processor, vídeos por status, taxa de sucesso e falha, p95 do processamento, DLQs.
- **Alertas** (`PrometheusRule`): DLQ com mensagem, taxa de falha acima de 20%, fila parada e processor sem réplica em prod. Runbook em [`hck-fiapx-infra-k8s/observabilidade/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/tree/main/observabilidade).
- **Logs** JSON (pino) com `correlacaoId`: o id nasce na requisição, vai para a metadata do objeto no S3 e para o envelope dos eventos, e permite seguir um vídeo de ponta a ponta (video → processor → notification).

Mais em [ADR 0012](adr/0012-prometheus-e-grafana.md).

## 10. CI/CD

| Etapa | Serviços (Node) | Web | Infra (Terraform) |
| --- | --- | --- | --- |
| PR | workflow reutilizável da organização: `lint`, `testes` (cobertura ≥ 80%), `integracao` (Testcontainers + MiniStack), `qualidade` (SonarQube em service container, quality gate), `contrato`, `build` da imagem, `seguranca` (`npm audit` + Trivy) | lint, Vitest com cobertura, Sonar, build; e2e com Playwright em push na `develop` | `fmt`, `validate`, `terraform test` (providers falsos), testes dos scripts |
| Merge | CD reutilizável: imagem no ECR `hck-fiapx-<serviço>:<env>-<sha>`, Secret montado do SSM, migrations (Job), `kubectl apply -k`, smoke | igual | `apply` pelo CD; gateway por `gateway.yml` |

`develop` publica em homolog e `main` em prod. Os passos que tocam a AWS ficam atrás da variável da organização `AWS_HABILITADO`, para que o desenvolvimento e o CI rodem sem depender do Lab. Os workflows comuns estão no repositório [`.github`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/.github/tree/main/.github/workflows).

## 11. Scripts de criação

Tudo é criado por código; nada é feito à mão no console. O índice completo, com a ordem, está em [`hck-fiapx-infra-db/docs/scripts-de-criacao.md`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/docs/scripts-de-criacao.md).

| O que | Onde |
| --- | --- |
| Plataforma (VPC, EKS, ECR, S3, SNS/SQS, add-ons) | [`hck-fiapx-infra-k8s/*.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s) |
| Borda (API Gateway, VPC link) | [`hck-fiapx-infra-k8s/gateway/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/tree/main/gateway) |
| Dados (RDS, Redis, DynamoDB, chave JWT, SSM) | [`hck-fiapx-infra-db/*.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db) |
| Bancos e usuários por serviço | [`hck-fiapx-infra-db/sql/bootstrap.sql.tftpl`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/sql/bootstrap.sql.tftpl) |
| Tabelas do auth | [`prisma/migrations/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/tree/main/prisma/migrations) e [`db/schema.sql`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/db/schema.sql) |
| Tabelas do video | [`prisma/migrations/`](../../prisma/migrations/) e [`db/schema.sql`](../../db/schema.sql) |
| Ambiente inteiro, na ordem | [`hck-fiapx-infra-db/scripts/subir-tudo.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/scripts/subir-tudo.sh) (e `derrubar-tudo.sh`) |
| Credenciais do Lab na organização | [`hck-fiapx-infra-k8s/scripts/aws-refresh.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/scripts/aws-refresh.sh) (e `.ps1`) |
| Ambiente local completo (Compose + MiniStack + 4 serviços + web) | [`hck-fiapx-web/scripts/ambiente-e2e.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/scripts/ambiente-e2e.sh) |

## 12. Decisões (ADRs)

| ADR | Decisão |
| --- | --- |
| [0001](adr/0001-aws-academy-com-eks.md) | AWS Academy com EKS, desenvolvimento local com MiniStack |
| [0002](adr/0002-nestjs-e-typescript.md) | NestJS e TypeScript no lugar do Go |
| [0003](adr/0003-quatro-servicos-e-uma-web.md) | Quatro serviços e uma página web |
| [0004](adr/0004-upload-direto-no-s3.md) | Upload direto no S3 por POST pré-assinado |
| [0005](adr/0005-evento-do-s3-como-gatilho.md) | Evento do S3 como gatilho do processamento |
| [0006](adr/0006-sns-e-sqs-com-dlq.md) | SNS e SQS com DLQ em toda fila, outbox nos serviços com banco |
| [0007](adr/0007-escala-do-processor-pelo-keda.md) | Escala do processor pelo KEDA, pela profundidade da fila |
| [0008](adr/0008-heartbeat-e-idempotencia.md) | Heartbeat de visibilidade e idempotência |
| [0009](adr/0009-jwt-rs256-com-jwks.md) | Autenticação própria com JWT RS256 e JWKS |
| [0010](adr/0010-postgres-redis-e-dynamodb.md) | PostgreSQL, Redis e DynamoDB |
| [0011](adr/0011-mailpit-para-e-mail.md) | Mailpit para o e-mail |
| [0012](adr/0012-prometheus-e-grafana.md) | Prometheus e Grafana |
| [0013](adr/0013-lgpd-e-retencao.md) | LGPD: dados mínimos e retenção curta |
| [0014](adr/0014-nuxt-ssr-no-eks.md) | Nuxt em SSR no EKS, com BFF |
| [0015](adr/0015-infra-sem-conta-fixa.md) | Infraestrutura sem conta fixa e credenciais da organização |

## Diagramas

Os diagramas são escritos em Mermaid ([diagramas/](diagramas/)) e o `.svg` de cada um é gerado com o mermaid-cli:

```bash
cd docs/arquitetura/diagramas
for f in *.mmd; do npx --yes @mermaid-js/mermaid-cli@11.4.2 -p cfg.json -i "$f" -o "${f%.mmd}.svg"; done
# ou, sem Chrome local:
for f in *.mmd; do docker run --rm -v "$PWD:/data" minlag/mermaid-cli:11.4.2 -i "/data/$f" -o "/data/${f%.mmd}.svg"; done
```
