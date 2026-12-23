# hck-fiapx-video-service

## O que é

API de vídeos do FIAP X: registra o vídeo e devolve o POST pré-assinado para o upload direto no S3, acompanha o status
pelos eventos de upload e de processamento, lista os vídeos do usuário e devolve o link do zip.

É também o repositório central da documentação do sistema ([`docs/arquitetura/`](docs/arquitetura/visao-geral.md)) e a fonte
dos schemas de eventos entre os serviços (`contratos/`): os outros repositórios guardam uma cópia idêntica, e o CI deles
compara com a daqui.

### Rotas

Prefixo global `/api` (nada reescreve o caminho no ingress nem no gateway). Todas exigem `Authorization: Bearer <token do auth-service>`
e só enxergam os vídeos do usuário do token: vídeo de outra pessoa responde 404, como se não existisse.

| Método | Rota                       | Resposta                                                                                          |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------------- |
| POST   | `/api/videos`              | `{ nomeArquivo, tamanhoBytes, contentType }` → 201 `{ videoId, status, upload: { url, campos } }` |
| GET    | `/api/videos`              | `?pagina=1&tamanho=20` (máx. 100) → `{ itens, pagina, tamanho, total }`, mais novos primeiro      |
| GET    | `/api/videos/:id`          | detalhe com `tentativas` e `duracaoProcessamentoMs`; 404 `VIDEO_NAO_ENCONTRADO`                   |
| GET    | `/api/videos/:id/download` | 200 `{ url, expiraEm }` (5 min); 409 `VIDEO_NAO_CONCLUIDO`                                        |
| DELETE | `/api/videos/:id`          | 204 (apaga original, zip e registro); 409 `VIDEO_EM_PROCESSAMENTO`                                |
| GET    | `/health`, `/metrics`      | internas                                                                                          |

Erros no formato `{ statusCode, codigo, mensagem, correlacaoId }`. No registro: 400 `EXTENSAO_NAO_SUPORTADA`
(mp4, avi, mov, mkv, wmv, flv, webm), `TAMANHO_EXCEDIDO` (padrão 500 MB) e `CONTENT_TYPE_INVALIDO` (precisa ser `video/*`).

A especificação OpenAPI é gerada do código: Swagger UI em `/api/videos/docs` (local e homolog, com `SWAGGER_HABILITADO=true`)
e o JSON versionado em [`docs/openapi.json`](docs/openapi.json).

### Upload

O arquivo não passa pela API. O cliente envia um `multipart/form-data` para `upload.url` com todos os `upload.campos` e,
por último, o campo `file`. O POST vale 15 minutos. A chave no bucket é `uploads/<usuarioId>/<videoId>.<ext>`, só com UUIDs, e o
nome original fica só no registro. Chave, `Content-Type` e metadata (`correlacao-id`, `nome-arquivo`, `email`, `nome`) estão
fixos na policy, então alterar qualquer campo do formulário faz o S3 responder 403.

```bash
curl -s -X POST "$URL" $(jq -r '.upload.campos | to_entries[] | "-F \(.key)=\(.value)"' registro.json) -F file=@video.mp4
```

### Cache

A listagem fica no Redis por 30 s (`fiapx:videos:<usuarioId>:<pagina>:<tamanho>`) e é invalidada a cada mudança nos vídeos
do usuário. Com o Redis fora do ar, a listagem lê do banco e o log avisa `cache indisponível` no máximo uma vez por minuto.

### Eventos

| Fila                                | O que chega                                                           | Efeito                                                                                                                      |
| ----------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `hck-fiapx-upload-eventos-<env>`    | evento do S3 (`ObjectCreated` em `uploads/`)                          | `AGUARDANDO_UPLOAD` → `NA_FILA`; upload sem registro ou depois de `EXPIRADO` tem o objeto apagado                           |
| `hck-fiapx-video-eventos-<env>`     | `ProcessamentoIniciado`, `VideoProcessado`, `VideoFalhou` (processor) | status pela máquina de status (abaixo); `VideoProcessado` de vídeo excluído apaga o zip órfão                               |
|                                     | `UsuarioExcluido` (auth)                                              | apaga registros, `uploads/<usuarioId>/`, `zips/<usuarioId>/` e o cache                                                      |
| `hck-fiapx-processamento-<env>-dlq` | evento do S3 que o processador não conseguiu tratar em 3 tentativas   | `FALHOU`/`ESGOTOU_TENTATIVAS` e `VideoFalhou` (com e-mail, nome e nome do arquivo) publicado pelo outbox para a notificação |

Cada mensagem é aplicada uma vez só: a chave (`eventoId`, `s3:<chave>:<eTag>` ou `dlq:<chave>:<eTag>`) é gravada em
`evento_processado` na mesma transação da mudança de status e do outbox, com a linha do vídeo travada. A ordem não importa:
`VideoProcessado` antes de `ProcessamentoIniciado` conclui, e o início que chega depois é ignorado. Evento fora do formato
esperado volta para a fila e, esgotado o redrive, vai para a DLQ; `s3:TestEvent` e chave fora do padrão são descartados com log.

### Status do vídeo

| De / evento         | Upload no S3 | `ProcessamentoIniciado` | `VideoProcessado` | `VideoFalhou` | Expiração (1 h) | `DELETE`          |
| ------------------- | ------------ | ----------------------- | ----------------- | ------------- | --------------- | ----------------- |
| `AGUARDANDO_UPLOAD` | `NA_FILA`    | `PROCESSANDO`           | `CONCLUIDO`       | `FALHOU`      | `EXPIRADO`      | apaga             |
| `NA_FILA`           | —            | `PROCESSANDO`           | `CONCLUIDO`       | `FALHOU`      | —               | apaga             |
| `PROCESSANDO`       | —            | — (tentativa + 1)       | `CONCLUIDO`       | `FALHOU`      | —               | 409               |
| `CONCLUIDO`         | —            | ignora                  | ignora            | ignora        | —               | apaga (zip junto) |
| `FALHOU`            | —            | ignora                  | ignora            | ignora        | —               | apaga             |
| `EXPIRADO`          | ignora       | ignora                  | ignora            | ignora        | —               | apaga             |

A tabela está em `src/modules/videos/domain/transicoes.ts` como dado, e cada célula tem teste.

### Expiração

A cada 5 minutos, um job marca como `EXPIRADO` os vídeos em `AGUARDANDO_UPLOAD` há mais de `PRAZO_UPLOAD_MINUTOS` (padrão 60).
Com várias réplicas, só uma roda por vez: o job pega `pg_try_advisory_xact_lock` e as outras pulam a rodada. O cache da
listagem de cada dono é invalidado. Um upload que chega depois da expiração é apagado do bucket.

### Métricas

Em `GET /metrics`, além das métricas padrão do Node e do HTTP:

| Métrica                                 | Tipo    | Labels         | O que mede                                                         |
| --------------------------------------- | ------- | -------------- | ------------------------------------------------------------------ |
| `fiapx_videos_transicoes_total`         | counter | `de`, `para`   | mudanças de status aplicadas (eventos e expiração)                 |
| `fiapx_videos_falhas_total`             | counter | `codigo`       | vídeos que terminaram em `FALHOU`, por código da falha             |
| `fiapx_videos_por_status`               | gauge   | `status`       | quantidade de vídeos em cada status, atualizada a cada 30 s        |
| `fiapx_fila_mensagens`                  | gauge   | `fila`, `tipo` | mensagens visíveis e em voo nas filas do ambiente (uma réplica lê) |
| `fiapx_fila_idade_mais_antiga_segundos` | gauge   | `fila`         | idade da mensagem mais antiga (CloudWatch, quando a conta permite) |

## Como rodar localmente

> Primeira vez no projeto? O [guia de execução](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/docs/guia-de-execucao.md) mostra o passo a passo do zero: clonar os repositórios, rodar
> tudo localmente e subir numa conta do AWS Academy.

**Só este serviço**, com as dependências do `docker-compose.dev.yml` (Postgres, Redis, MiniStack e Mailpit):

```bash
npm ci
npm run dev:up            # Postgres, Redis, MiniStack e Mailpit
npm run aws:local         # tópicos, filas e bucket no MiniStack
cp .env.example .env
npm run db:migrate
npm run start:dev         # http://localhost:3002/health e http://localhost:3002/api/videos/docs
```

O token vem do auth-service rodando em `http://localhost:3001` (`JWKS_URL` e `JWT_ISSUER` do `.env.example`).

**O sistema inteiro** (os 4 serviços e a web, com as dependências) sobe com o script da web, com os repositórios clonados
lado a lado:

```bash
cd ../hck-fiapx-web
npm run e2e:ambiente            # http://localhost:3000
npm run e2e:ambiente -- --parar
```

### Collection da API

[`bruno/FIAP-X/`](bruno/FIAP-X/) é uma collection do [Bruno](https://www.usebruno.com/) com o fluxo da API, em ordem:
cadastro (e-mail novo a cada execução), login (o token fica na variável `token`), minha conta, registrar vídeo (guarda o
`videoId`), listar, consultar, download, excluir vídeo e excluir conta. Ambientes `local` (auth em 3001, video em 3002) e
`homolog` (troque `gatewayUrl` pela URL do gateway do ambiente).

```bash
npx --yes @usebruno/cli@4.4.0 run --env local   # dentro de bruno/FIAP-X
```

O envio do arquivo ao S3 não está na collection (é multipart com campos que mudam a cada registro); sem ele o vídeo fica em
`AGUARDANDO_UPLOAD` e o download responde 409, que é o que a collection confere. O fluxo completo com arquivo está na página
web e no teste de carga ([`scripts/carga/`](scripts/carga/README.md)). Para o Postman, importe
[`bruno/fiapx.postman_collection.json`](bruno/fiapx.postman_collection.json).

## Testes e cobertura

- `npm run test:cov`: unitários, HTTP e BDD (`test/bdd/features`), cobertura mínima de 80% (linhas e branches);
- `npm run test:integracao`: Postgres, Redis e MiniStack com Testcontainers (Docker ligado), incluindo o POST real no S3, o
  formulário adulterado e o BDD do ciclo do vídeo (`test/bdd/features/ciclo-video.feature`, com o processador simulado);
- `npm run test:contratos`: exemplos e schemas de `contratos/`;
- `npm run sonar:scan`: análise no SonarQube e quality gate "Cobertura 80" (o mesmo script do CI; precisa de um SonarQube
  em `SONAR_HOST_URL`, padrão `http://localhost:9000`).

![Análise no SonarQube](docs/evidencias/sonar.png)

## CI/CD

- **CI** (`.github/workflows/ci.yml`, workflow comum da organização) em todo PR para `develop` e `main`: `lint` (com a
  conferência de que `docs/openapi.json` está atualizado), `testes`, `integracao`, `qualidade` (SonarQube), `build` da imagem e
  `seguranca` (`npm audit` e Trivy).
- **CD** (`.github/workflows/cd.yml`): push na `develop` publica em homolog e na `main` em prod. Imagem no ECR
  `hck-fiapx-video-service:<ambiente>-<sha>`, Secret montado do SSM (`/fiapx/<ambiente>/...`), Job de migrations e
  `kubectl apply -k k8s/overlays/<ambiente>`. Só roda com a variável da organização `AWS_HABILITADO=true`.
- `k8s/base`: Deployment (2 réplicas, porta 3002), Service, HPA (2 a 6 réplicas, CPU 70%), Ingress em `/api/videos` e
  ServiceMonitor. O overlay de homolog liga o Swagger.

## Configuração

| Variável                                                                       | Padrão                   | Uso                                                 |
| ------------------------------------------------------------------------------ | ------------------------ | --------------------------------------------------- |
| `DATABASE_URL`                                                                 | — (obrigatória)          | PostgreSQL `fiapx_video_<env>`                      |
| `REDIS_URL`                                                                    | `redis://localhost:6379` | cache da listagem                                   |
| `JWT_ISSUER`, `JWKS_URL`                                                       | auth local (3001)        | validação do token emitido pelo auth-service        |
| `S3_BUCKET_VIDEOS`                                                             | — (obrigatória)          | bucket de vídeos e zips                             |
| `SNS_TOPICO_EVENTOS_ARN`                                                       | — (obrigatória)          | tópico onde o outbox publica                        |
| `SQS_UPLOAD_EVENTOS_URL`, `SQS_VIDEO_EVENTOS_URL`, `SQS_PROCESSAMENTO_DLQ_URL` | — (obrigatórias)         | filas consumidas                                    |
| `TAMANHO_MAXIMO_BYTES`                                                         | `524288000`              | limite do upload (imposto na assinatura do POST)    |
| `PRAZO_UPLOAD_MINUTOS`                                                         | `60`                     | prazo para o upload antes de `EXPIRADO`             |
| `OUTBOX_INTERVALO_MS`                                                          | `2000`                   | intervalo do relay do outbox                        |
| `SWAGGER_HABILITADO`                                                           | `false`                  | serve a Swagger UI em `/api/videos/docs`            |
| `AWS_REGION`, `AWS_ENDPOINT_URL`                                               | `us-east-1`, —           | `AWS_ENDPOINT_URL` só no ambiente local (MiniStack) |
| `PORT`, `LOG_LEVEL`                                                            | `3002`, `info`           |                                                     |

Os valores locais estão em [`.env.example`](.env.example). Na nuvem, os segredos e endereços vêm do SSM pelo CD.

## Links

- [Visão geral da arquitetura](docs/arquitetura/visao-geral.md), [antes e depois](docs/arquitetura/antes-e-depois.md),
  [ADRs](docs/arquitetura/adr/), [segurança e LGPD](docs/arquitetura/seguranca-e-lgpd.md), [revisão OWASP](docs/arquitetura/revisao-owasp.md)
- [Arquitetura deste serviço](docs/arquitetura/visao-geral.md#3-containers) e [OpenAPI](docs/openapi.json)
- Banco: [`prisma/schema.prisma`](prisma/schema.prisma), [`prisma/migrations/`](prisma/migrations/), [`db/schema.sql`](db/schema.sql)
- Teste de carga: [`scripts/carga/`](scripts/carga/README.md); preparação da demo: [`scripts/demo/`](scripts/demo/README.md)
- Organização: [FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK)
