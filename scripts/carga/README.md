# Teste de carga (k6)

Reproduz a cena do vídeo de entrega: N vídeos enviados de uma vez, acompanhados até o estado final.

Fluxo do `carga.js`:

1. `setup()` cadastra e loga `carga+<timestamp>@fiapx.local` (um único login, por causa do limite de 5/min por IP+e-mail do `POST /api/auth/login`; se vier 429, espera 1 min e tenta de novo).
2. Cada VU (`QUANTIDADE` VUs, 1 iteração) faz `POST /api/videos` e envia o arquivo `videos/video-NN.mp4` por `POST` multipart ao S3 pré-assinado (campos primeiro, arquivo por último).
3. Um VU extra consulta `GET /api/videos` a cada 5 s até todos estarem em estado final (`CONCLUIDO`, `FALHOU` ou `EXPIRADO`), com timeout de 15 min.
4. `teardown()` faz `DELETE /api/auth/me`, que apaga usuário, vídeos e objetos via `UsuarioExcluido`.

Saídas: checks `todos CONCLUIDO`, `nenhum FALHOU`, `nenhuma requisição 5xx`; métrica `tempo_ate_ultimo_pronto_ms` (do fim do setup até o último vídeo final); contadores `videos_concluidos`, `videos_falhos`, `videos_nao_concluidos`. Qualquer check ou threshold violado faz o k6 sair com código ≠ 0.

## Pré-requisitos

- [k6](https://k6.io/docs/get-started/installation/) (ou `docker run grafana/k6`, montando esta pasta em `/s`).
- ffmpeg (só para gerar os vídeos).
- URL do gateway do ambiente (output do Terraform da spec 11), sem barra no final.

## Rodar

```bash
./gerar-videos.sh 20            # 20 vídeos de 30 s (~1 MB cada) em ./videos (git-ignorada)
# QUANTIDADE=50 em prod: ./gerar-videos.sh 50

k6 run -e GATEWAY_URL=https://<id>.execute-api.us-east-1.amazonaws.com -e QUANTIDADE=20 carga.js
```

Variáveis opcionais: `PASTA_VIDEOS` (padrão `./videos`), `TIMEOUT_MIN` (15), `INTERVALO_S` (5). `QUANTIDADE` precisa ter ao menos esse número de arquivos gerados (o índice dá a volta se houver menos). Via Docker (Git Bash: `MSYS_NO_PATHCONV=1`):

```bash
docker run --rm -v "$PWD:/s" -w /s grafana/k6 run -e GATEWAY_URL=https://<gateway> -e QUANTIDADE=20 carga.js
```

### Homolog e prod

- **Homolog:** `GATEWAY_URL` do gateway de homolog, `QUANTIDADE=20`. Esperado: 20/20 `CONCLUIDO`, DLQ = 0.
- **Prod:** `GATEWAY_URL` do gateway de prod, `QUANTIDADE=50` (max 10 pods do processor). ⏸ **Fase AWS:** os 50 em prod só rodam depois do deploy no Lab AWS, e os números e prints vão para a doc (spec 14).

## O que esperar no dashboard "Processamento de vídeos" (Grafana, `$namespace` = ambiente)

- "Fila de processamento × pods do processor": a fila sobe até perto de `QUANTIDADE` e os pods do processor sobem (homolog max 5, prod max 10); depois a fila zera e os pods voltam a 0 após o `cooldownPeriod` do KEDA.
- "Vídeos por status": migração `AGUARDANDO_UPLOAD → NA_FILA → PROCESSANDO → CONCLUIDO`; `FALHOU` fica em 0.
- "Mensagens nas DLQs": 0 do começo ao fim.

## Conferir que não sobrou lixo (pós-carga)

O e-mail do usuário aparece no log do k6 (`usuário de carga: carga+...`).

1. O `teardown` imprime `DELETE /api/auth/me → 204`.
2. O token do usuário deixa de valer? `GET /api/videos` com ele deve dar **401** (o usuário não existe mais); `curl -i -H "Authorization: Bearer <token>" $GATEWAY_URL/api/videos`.
3. O prefixo S3 do usuário está vazio (aguarde a limpeza assíncrona, alguns segundos): `aws s3 ls s3://<bucket-videos>/ --recursive | grep <usuarioId>` não deve listar nada. O `usuarioId` está no `sub` do token (ou em `GET /api/auth/me` antes da exclusão).

## Testar o script sem cluster

`mock/gateway-mock.js` simula o gateway (cadastro, login com limite, registro, upload multipart, lista com estados evoluindo, exclusão):

```bash
node mock/gateway-mock.js                    # :8080; MOCK_FALHAR=1 deixa 1 vídeo em FALHOU
./gerar-videos.sh 3
k6 run -e GATEWAY_URL=http://localhost:8080 -e QUANTIDADE=3 -e INTERVALO_S=1 carga.js
curl localhost:8080/__estado                 # usuariosAtivos deve ser 0 depois do teardown
```

(Dentro do Docker, use `http://host.docker.internal:8080`.) Com `MOCK_FALHAR=1`, os checks `todos CONCLUIDO` e `nenhum FALHOU` falham e o k6 sai com código 99.

## Limitações e limpeza manual

- `tempo_ate_ultimo_pronto_ms` é medido **desde o fim do `setup()`** e **não é emitido em timeout** (só quando todos chegam ao estado final).
- O alvo do acompanhamento é o número de vídeos efetivamente registrados (o usuário é novo, então a lista é a dos registros 201): se algum registro falhar, o check `registro 201` reprova e o acompanhamento não espera os 15 min inteiros, só a janela de registro (`JANELA_REGISTRO_S`, padrão 120 s) quando faltam registros. Respostas não-200 da listagem são logadas com o status (429 espera 2 s extras).
- Variáveis extras: `ENVIO_MAX_MIN` (padrão 15, tempo máximo do cenário de envio; aumente para `QUANTIDADE` alto), `JANELA_REGISTRO_S`, `ESPERA_429_S` (61). `setupTimeout` é 5 min por causa do retry de 429 no login.
- O mock **não valida policy, assinatura nem a ordem real dos campos do S3**; isso só se valida na fase AWS (⏸), contra o bucket real.
- O `teardown()` **não roda** em Ctrl+C, em abort do k6 nem se o `setup()` falhar no login. Limpeza manual: faça login com o e-mail `carga+<ts>@fiapx.local` (impresso no log do k6; a senha é `Carga#12345678`) e chame `DELETE $GATEWAY_URL/api/auth/me`. Se o login falhar no setup, o script imprime `LIMPEZA MANUAL` com e-mail e senha.
- O mock simula o limite de login por e-mail; `MOCK_429=1` devolve 429 no 1º login para exercitar o retry (o teste leva ~1 min por causa da espera de 61 s).
