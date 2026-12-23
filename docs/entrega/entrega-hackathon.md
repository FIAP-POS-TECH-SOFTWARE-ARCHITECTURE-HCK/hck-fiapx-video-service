# Hackathon FIAP X — Documento de entrega

Hackathon | FIAP Pós Tech 15SOAT

## 1. Identificação

**Grupo:** Integradores · **Turma:** 15SOAT

| Nome completo      | RM     |
| ------------------ | ------ |
| Lucas Gardini Dias | 372237 |
| Thiago Aio         | 372238 |

## 2. Repositórios

Organização: [FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK)

| Repositório                                                                                                                   | Conteúdo                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [`hck-fiapx-auth-service`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service)                 | Cadastro, login e emissão de JWT (RS256/JWKS) — PostgreSQL                                                                     |
| [`hck-fiapx-video-service`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service)               | API de vídeos: upload pré-assinado, status e download do zip — PostgreSQL e Redis. Também guarda a documentação da arquitetura |
| [`hck-fiapx-processor`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor)                       | Worker que extrai os frames com ffmpeg e gera o zip — SQS e S3                                                                 |
| [`hck-fiapx-notification-service`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service) | E-mail com o resultado do processamento — DynamoDB                                                                             |
| [`hck-fiapx-web`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web)                                   | Página web (Nuxt SSR com BFF)                                                                                                  |
| [`hck-fiapx-infra-k8s`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s)                       | VPC, EKS, ECR, S3, SNS/SQS, API Gateway, KEDA, Prometheus/Grafana e Mailpit — Terraform                                        |
| [`hck-fiapx-infra-db`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db)                         | RDS PostgreSQL, Redis, DynamoDB e os scripts `subir-tudo.sh` e `derrubar-tudo.sh` — Terraform                                  |
| [`.github`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/.github)                                               | Perfil da organização e workflows comuns de CI e CD                                                                            |

## 3. Vídeo

PREENCHER: link do YouTube (não listado) e a duração final (no máximo 10:00).

## 4. Arquitetura

![Containers do FIAP X](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/diagramas/containers.svg)

O usuário entra pela página web ou pela API, sempre pelo API Gateway, que valida o JWT nas rotas protegidas. Atrás dele,
num cluster EKS, ficam a web (Nuxt) e quatro serviços NestJS:

- **auth-service:** cadastro, login e JWT RS256;
- **video-service:** registro dos vídeos, status e links;
- **processor:** worker sem HTTP que roda o ffmpeg;
- **notification-service:** e-mail.

O fluxo de um vídeo:

1. A web pede ao video-service um POST pré-assinado e envia o vídeo **direto ao S3**. O vídeo não passa pelo gateway nem
   pelos pods.
2. O S3 publica o `ObjectCreated` num tópico SNS, que entrega a mensagem na fila SQS de processamento.
3. O KEDA sobe um pod do processor por mensagem na fila: de 0 a 5 em homolog e de 1 a 10 em prod.
4. Cada pod extrai 1 frame por segundo (PNG), grava o zip no S3 e publica `VideoProcessado` ou `VideoFalhou`.
5. O video-service atualiza o status, e o notification-service manda o e-mail de falha (pelo Mailpit).

Para não perder nada em pico:

- as mensagens ficam retidas por 4 dias na fila;
- um heartbeat estende a visibilidade da mensagem enquanto o ffmpeg roda;
- o processamento é idempotente por `videoId`;
- depois de 3 entregas, a mensagem vai para uma DLQ, e o vídeo vira `FALHOU` com aviso ao usuário;
- auth e video publicam seus eventos por outbox.

Documentação completa:
[visão geral](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/visao-geral.md),
[antes e depois](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/antes-e-depois.md)
e [diagramas](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/tree/main/docs/arquitetura/diagramas).

### Principais decisões

As 15 decisões estão registradas como ADRs em
[`docs/arquitetura/adr/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/tree/main/docs/arquitetura/adr).
As que mais moldam o sistema:

| Decisão                                             | Por quê                                                                                                                                                     |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upload e download direto no S3 por URL pré-assinada | o gateway limita payload e tempo; o vídeo não ocupa memória nem banda dos pods                                                                              |
| Evento do S3 como gatilho do processamento          | não depende de o navegador voltar depois do upload; o arquivo no S3 prova que o upload terminou                                                             |
| SNS + SQS com DLQ em toda fila                      | serviço gerenciado, sem estado a perder no reset do Lab; falha permanente não fica em loop                                                                  |
| Processor escalado pelo KEDA, 1 vídeo por pod       | o ffmpeg usa muita CPU, então a fila é a métrica certa; limites de CPU, memória e disco ficam previsíveis                                                   |
| Auth própria com JWT RS256 e JWKS                   | o enunciado pede usuário e senha; o JWT authorizer nativo do API Gateway valida o token sem Lambda                                                          |
| PostgreSQL, Redis e DynamoDB                        | um RDS com um banco por serviço economiza crédito sem misturar dados; o Redis serve de cache da listagem; o DynamoDB guarda a idempotência das notificações |
| Mailpit para e-mail                                 | o SES costuma vir bloqueado no Lab; a interface web do Mailpit mostra o e-mail na demo                                                                      |
| Nuxt SSR no EKS com BFF                             | o token fica em cookie `httpOnly`, e a web usa o mesmo pipeline dos serviços                                                                                |

## 5. Requisitos atendidos

| Requisito                         | Como                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| RF1 vários vídeos ao mesmo tempo  | KEDA escala o processor pela fila, com 1 vídeo por pod (até 10 pods em prod)                            |
| RF2 não perder requisição em pico | upload direto ao S3, retenção da SQS, heartbeat, idempotência, DLQ e outbox                             |
| RF3 usuário e senha               | auth-service (argon2id e limite de tentativas), JWT RS256 e JWT authorizer no gateway                   |
| RF4 listagem de status do usuário | `GET /api/videos` filtrado pelo token, com cache Redis, e a tela "Meus vídeos"                          |
| RF5 notificar em caso de erro     | `VideoFalhou` → notification-service → e-mail pelo Mailpit                                              |
| RT1 persistência                  | RDS PostgreSQL, DynamoDB e S3                                                                           |
| RT2 escalabilidade                | serviços sem estado com HPA, processor com KEDA, cluster-autoscaler e filas                             |
| RT3 GitHub                        | 8 repositórios na organização, `main` protegida                                                         |
| RT4 testes                        | unitários, BDD, integração (Testcontainers e MiniStack), e2e (Playwright), carga (k6) e cobertura ≥ 80% |
| RT5 CI/CD                         | CI em todo PR, CD por ambiente (`develop` → homolog, `main` → prod)                                     |

A tabela completa, com a evidência de cada requisito (código, teste, print e minuto do vídeo), está no
[checklist de requisitos](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/entrega/checklist-requisitos.md).

## 6. Qualidade

Todo PR passa pelos mesmos checks, obrigatórios na `main`: `lint`, `testes`, `integracao`, `qualidade` (SonarQube com o
quality gate "Cobertura 80"), `contrato`, `build` e `seguranca` (`npm audit` e Trivy).

Cobertura dos testes unitários, HTTP e BDD (`npm run test:cov`, branch `develop` em 22/12/2026):

| Repositório          | Linhas | Branches | SonarQube                                                                                                                                              |
| -------------------- | ------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| auth-service         | 98,5%  | 85,6%    | [quality gate aprovado](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/docs/evidencias/sonar.png)         |
| video-service        | 99,9%  | 87,9%    | [quality gate aprovado](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/evidencias/sonar.png)        |
| processor            | 99,8%  | 91,0%    | [quality gate aprovado](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/docs/evidencias/sonar.png)            |
| notification-service | 100%   | 93,3%    | [quality gate aprovado](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-notification-service/blob/main/docs/evidencias/sonar.png) |
| web                  | 99,0%  | 95,8%    | [quality gate aprovado](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/docs/evidencias/sonar.png)                  |

## 7. Observabilidade

Prometheus e Grafana (`kube-prometheus-stack`) dentro do cluster. Cada serviço expõe `/metrics`, e os logs são JSON com
`correlacaoId`, o que permite seguir um vídeo de ponta a ponta.

O dashboard "Processamento de vídeos" tem estes painéis:

- fila × pods do processor;
- vídeos por status;
- taxa de sucesso e falha;
- p95 do processamento;
- DLQs.

Os alertas disparam para:

- DLQ com mensagem;
- taxa de falha acima de 20%;
- fila parada;
- processor sem réplica em prod.

PREENCHER: print do dashboard durante a carga de 50 vídeos em prod.

## 8. Segurança e LGPD

- **Dados mínimos:** nome, e-mail e o hash argon2id da senha. Os logs não têm e-mail nem nome.
- **Acesso só do dono:** vídeos e zips num bucket privado, separados por `usuarioId`, acessíveis só por URL pré-assinada
  curta (15 min para enviar e 5 min para baixar). O token da web fica em cookie `httpOnly`.
- **Retenção curta:**
  - o vídeo original é apagado depois do processamento;
  - o zip é apagado em 7 dias;
  - um upload que nunca chega expira em 1 h.
- **Exclusão da conta:** apaga vídeos, zips e registros em todos os serviços (evento `UsuarioExcluido`).
- **Revisão OWASP Top 10** de cada superfície e check de segurança em todo PR.

Detalhes:
[segurança e LGPD](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/seguranca-e-lgpd.md)
e [revisão OWASP](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/revisao-owasp.md).

## 9. Como rodar

O [guia de execução](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/docs/guia-de-execucao.md)
leva do zero (ferramentas e clone dos 8 repositórios) até o sistema rodando, localmente ou numa conta AWS própria.
Resumo:

- **Localmente** (Docker Compose, MiniStack, os 4 serviços e a web):
  [`hck-fiapx-web/scripts/ambiente-e2e.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/scripts/ambiente-e2e.sh).
  Cada repositório explica no README como rodar e testar o próprio serviço.
- **Na AWS** (homolog e prod):
  [`hck-fiapx-infra-db/scripts/subir-tudo.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/scripts/subir-tudo.sh)
  sobe tudo na ordem, depois do `aws-refresh`. O
  [índice dos scripts de criação](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/docs/scripts-de-criacao.md)
  lista o Terraform, as migrations e o `schema.sql` de cada banco.

PREENCHER: URL da web em prod (`/fiapx/prod/web-url`), se o ambiente ainda estiver no ar na correção.
