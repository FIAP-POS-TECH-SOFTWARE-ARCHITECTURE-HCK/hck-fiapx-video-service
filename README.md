# hck-fiapx-video-service

API de vídeos do FIAP X: registra o vídeo e devolve o POST pré-assinado para o upload direto no S3, acompanha o status
pelos eventos de upload e de processamento, lista os vídeos do usuário e devolve o link do zip.

Também é a fonte do contrato de eventos entre os serviços (`contratos/`): os outros repositórios guardam uma cópia idêntica,
e o CI deles compara com a deste.

## Rotas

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

## Eventos

| Fila                                | O que chega                                                           | Efeito                                                                                                                      |
| ----------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `hck-fiapx-upload-eventos-<env>`    | evento do S3 (`ObjectCreated` em `uploads/`)                          | `AGUARDANDO_UPLOAD` → `NA_FILA`; upload sem registro ou depois de `EXPIRADO` tem o objeto apagado                           |
| `hck-fiapx-video-eventos-<env>`     | `ProcessamentoIniciado`, `VideoProcessado`, `VideoFalhou` (processor) | status pela máquina de status (abaixo); `VideoProcessado` de vídeo excluído apaga o zip órfão                               |
|                                     | `UsuarioExcluido` (auth)                                              | apaga registros, `uploads/<usuarioId>/`, `zips/<usuarioId>/` e o cache                                                      |
| `hck-fiapx-processamento-<env>-dlq` | evento do S3 que o processador não conseguiu tratar em 3 tentativas   | `FALHOU`/`ESGOTOU_TENTATIVAS` e `VideoFalhou` (com e-mail, nome e nome do arquivo) publicado pelo outbox para a notificação |

Cada mensagem é aplicada uma vez só: a chave (`eventoId`, `s3:<chave>:<eTag>` ou `dlq:<chave>:<eTag>`) é gravada em
`evento_processado` na mesma transação da mudança de status e do outbox, com a linha do vídeo travada. A ordem não importa:
`VideoProcessado` antes de `ProcessamentoIniciado` conclui, e o início que chega depois é ignorado. Evento fora do contrato
volta para a fila e, esgotado o redrive, vai para a DLQ; `s3:TestEvent` e chave fora do padrão são descartados com log.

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

## Métricas

Em `GET /metrics`, além das métricas padrão do Node e do HTTP:

| Métrica                         | Tipo    | Labels       | O que mede                                                  |
| ------------------------------- | ------- | ------------ | ----------------------------------------------------------- |
| `fiapx_videos_transicoes_total` | counter | `de`, `para` | mudanças de status aplicadas (eventos e expiração)          |
| `fiapx_videos_falhas_total`     | counter | `codigo`     | vídeos que terminaram em `FALHOU`, por código da falha      |
| `fiapx_videos_por_status`       | gauge   | `status`     | quantidade de vídeos em cada status, atualizada a cada 30 s |

## Deploy

`k8s/base` tem Deployment (2 réplicas, porta 3002), Service, HPA (2 a 6 réplicas, CPU 70%), Ingress em `/api/videos` e
ServiceMonitor; `k8s/overlays/{homolog,prod}` trocam o namespace. O workflow `cd.yml` roda em push na `develop` (homolog) e
na `main` (prod), aplica as migrations e monta o Secret a partir do SSM (`/fiapx/{ambiente}/...`). Fica desligado até
`vars.AWS_HABILITADO` ser `true`.

## Rodar local

```bash
npm ci
npm run dev:up            # Postgres, Redis, MiniStack e Mailpit
npm run aws:local         # tópicos, filas e bucket no MiniStack
cp .env.example .env
npm run db:migrate
npm run start:dev         # http://localhost:3002/health
```

O token vem do auth-service rodando em `http://localhost:3001` (`JWKS_URL` e `JWT_ISSUER` do `.env.example`).

## Testes

- `npm run test:cov`: unitários, HTTP e BDD (`test/bdd/features`), cobertura mínima de 80%;
- `npm run test:integracao`: Postgres, Redis e MiniStack com Testcontainers (Docker ligado), incluindo o POST real no S3, o
  formulário adulterado e o BDD do ciclo do vídeo (`test/bdd/features/ciclo-video.feature`, com o processador simulado);
- `npm run test:contratos`: exemplos e schemas de `contratos/`;
- `npm run db:schema`: regenera `db/schema.sql` a partir do `prisma/schema.prisma`.
