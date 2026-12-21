# Revisão OWASP Top 10

Revisão das superfícies do FIAP X contra o OWASP Top 10 (2021): login, cadastro, upload, listagem, download, mensageria e web. Cada linha aponta o arquivo ou o teste que prova o controle. Os caminhos começam pelo nome do repositório.

Superfícies:

- **Login e cadastro:** `POST /api/auth/login`, `POST /api/auth/cadastro`, `DELETE /api/auth/me`.
- **Upload:** `POST /api/videos` devolve um POST pré-assinado e o navegador envia o arquivo direto ao S3.
- **Listagem e download:** `GET /api/videos`, `GET /api/videos/:id`, `GET /api/videos/:id/download` (URL pré-assinada do zip).
- **Mensageria:** eventos entre os serviços por SNS e SQS (`UploadConcluido`, `ProcessamentoIniciado`, `VideoProcessado`, `VideoFalhou`, `UsuarioExcluido`).
- **Web:** páginas Nuxt e rotas `/bff/*`, que guardam o token em cookie `httpOnly`.

## Tabela

| Item | Risco no FIAP X | Controle | Evidência |
| --- | --- | --- | --- |
| **A01** Controle de acesso | Ver, baixar ou apagar vídeo de outra pessoa trocando o `id` | Toda consulta filtra pelo `sub` do JWT; vídeo de outro usuário responde 404 (não 403, para não confirmar que existe). As chaves no S3 ficam em `uploads/<usuarioId>/` e `zips/<usuarioId>/`, montadas pelo servidor | `hck-fiapx-video-service/src/common/auth/jwt.guard.ts`, `hck-fiapx-video-service/src/modules/videos/presentation/videos.http.spec.ts` (404 para vídeo alheio), `hck-fiapx-video-service/src/modules/videos/infrastructure/videos.prisma.repositorio.spec.ts` |
| **A02** Falhas criptográficas | Token forjado, dados lidos em trânsito ou em repouso | JWT RS256 com `iss`, `aud` e `exp` (1 h) conferidos; chave privada só no auth, pública pelo JWKS. TLS na borda (API Gateway) e HSTS na web. S3 com SSE (AES-256) e bloqueio de acesso público; RDS com `storage_encrypted`. Senha com argon2id | `hck-fiapx-auth-service/src/modules/usuarios/infrastructure/emissor-token.jose.ts`, `hck-fiapx-video-service/src/common/auth/jwt.guard.ts`, `hck-fiapx-infra-k8s/s3.tf`, `hck-fiapx-infra-db/rds.tf`, `hck-fiapx-web/server/utils/cabecalhos.ts` |
| **A03** Injeção | SQL pelo nome do arquivo ou filtro; comando no ffmpeg; HTML no nome do arquivo | Prisma com consultas parametrizadas, sem SQL montado à mão. ffmpeg e ffprobe por `spawn` com lista de argumentos, sem shell. A web mostra nomes sempre como texto (`v-html` proibido no lint) e o e-mail escapa o HTML | `hck-fiapx-processor/src/processamento/executar-comando.ts`, `hck-fiapx-web/eslint.config.mjs` (`vue/no-v-html`), `hck-fiapx-notification-service/src/notificacoes/templates/` |
| **A04** Design inseguro | Arquivo enorme, zip bomb, vídeo que trava o processamento, enumeração de contas | Limite de 500 MB no próprio POST pré-assinado (`content-length-range`), validado também no navegador. `ffprobe` antes do ffmpeg: o que não é vídeo falha com `FORMATO_INVALIDO` e vídeo acima de 1800 s com `VIDEO_MUITO_LONGO`. Limites de CPU, memória e disco no pod do processor. O zip é gerado pelo sistema e nunca descompactado. O cadastro revela que o e-mail já existe (409): risco aceito, porque o usuário precisa saber, e mitigado pelo rate limit | `hck-fiapx-video-service/src/modules/videos/infrastructure/armazenamento.s3.ts`, `hck-fiapx-processor/src/processamento/sondagem-video.ts`, `hck-fiapx-processor/k8s/base/deployment.yaml` (2 CPU, 2 Gi, 8 Gi de disco) |
| **A05** Configuração insegura | Cabeçalhos ausentes, bucket público, métricas expostas, framework anunciado | `helmet` nos 4 serviços. Web com CSP por nonce, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy` e sem `X-Powered-By`. Bucket privado com acesso público bloqueado. `/metrics` e o Mailpit respondem 404 no ingress; o smoke da borda confere que `/metrics` não responde por fora. Imagens sem npm, yarn e corepack | `hck-fiapx-*/src/app.setup.ts`, `hck-fiapx-web/server/plugins/csp.ts`, `hck-fiapx-web/test/server/cabecalhos.spec.ts`, `hck-fiapx-infra-k8s/values/ingress-nginx.yaml`, `hck-fiapx-infra-k8s/gateway/test/smoke.sh` (passo 7), `hck-fiapx-*/Dockerfile` |
| **A06** Componentes vulneráveis | Dependência com CVE alta entrando por atualização | Check `ci / seguranca` em todo PR: `npm audit --omit=dev --audit-level=high` e `trivy image` (HIGH e CRITICAL com correção). As vulnerabilidades encontradas na primeira execução foram corrigidas (`tar` na web, `effect` e `deepmerge-ts` no auth e no video, `busybox` e ferramentas do Node nas imagens) | `.github/.github/workflows/ci-servico-node.yml` (job `seguranca`) |
| **A07** Falhas de autenticação | Força bruta, senha fraca, descoberta de contas pelo login | argon2id. Login limitado a 5 tentativas por minuto no auth, mais o throttling do gateway. Mensagem única para e-mail inexistente e senha errada ("E-mail ou senha inválidos"). Senha de 8 a 72 caracteres. Token de 1 h, guardado pela web em cookie `httpOnly` e `sameSite=lax`, nunca no JavaScript | `hck-fiapx-auth-service/src/modules/usuarios/infrastructure/hash-senha.argon2.ts`, `hck-fiapx-auth-service/src/modules/usuarios/presentation/limite-login.guard.ts`, `hck-fiapx-auth-service/src/modules/usuarios/application/autenticar-usuario.use-case.ts`, `hck-fiapx-infra-k8s/gateway/api.tf`, `hck-fiapx-web/server/utils/sessao.ts` |
| **A08** Integridade de dados | Evento malformado ou forjado mudando o status de um vídeo | Todo evento é validado contra o JSON Schema do contrato antes de ser aplicado; fora do contrato vai para a DLQ, com alerta. Processamento idempotente por `eventoId`. O CI confere que `contratos/` é igual em todos os serviços. Mudança de status do vídeo só pelos eventos, nunca pela API | `hck-fiapx-video-service/contratos/schemas/`, `hck-fiapx-auth-service/src/modules/mensageria/validador-contratos.ts`, `hck-fiapx-video-service/src/modules/videos/presentation/consumidores/video-eventos.consumidor.spec.ts`, job `ci / contrato` |
| **A09** Logs e monitoramento | Não perceber falha ou abuso; vazar dado pessoal no log | Logs JSON com `correlacaoId` de ponta a ponta. Campos `senha`, `email`, `nome`, `authorization` e cookies redigidos pelo logger. Dashboard e alertas de DLQ, taxa de falha e fila parada. Log de acesso do API Gateway sem IP, user agent e cabeçalhos. Verificado no ambiente local: depois do fluxo completo, nenhum e-mail, senha ou nome nos logs dos 5 deployáveis | `hck-fiapx-*/src/common/logging/logger.module.ts`, `hck-fiapx-infra-k8s/gateway/api.tf`, `hck-fiapx-infra-k8s/observabilidade/` |
| **A10** SSRF | Fazer um serviço buscar uma URL escolhida pelo usuário | Nenhum serviço busca URL vinda do usuário. O processor lê do S3 pela chave do evento (montada pelo video-service); a web só chama os endereços internos fixos do auth e do video. Os downloads usam URL pré-assinada gerada pelo servidor | `hck-fiapx-processor/src/processamento/`, `hck-fiapx-web/server/utils/cliente-api.ts` |

## Expirações

| O quê | Validade | Onde | Teste |
| --- | --- | --- | --- |
| Token de acesso | 1 h | `hck-fiapx-auth-service/src/modules/usuarios/infrastructure/emissor-token.jose.ts` | testes do auth |
| POST pré-assinado de upload | 15 min | `VALIDADE_UPLOAD_SEGUNDOS` em `armazenamento.s3.ts` | `test/e2e-nuvem/expiracoes.sh` (403 aos 16 min) |
| URL de download do zip | 5 min, só aquele objeto | `VALIDADE_DOWNLOAD_SEGUNDOS` em `armazenamento.s3.ts` | `test/e2e-nuvem/expiracoes.sh` (403 `Request has expired` aos 6 min) |
| Vídeo registrado sem upload | `PRAZO_UPLOAD_MINUTOS` (60 min) | `expirar-uploads-pendentes.use-case.ts` | `test/e2e-nuvem/expiracoes.sh` (`EXPIRADO`) |

## Como verificar

```bash
# No ambiente local (web): cabeçalhos e CSP
curl -sI http://localhost:3000/entrar

# Na AWS, pelo gateway (precisa de aws, kubectl, node e ffmpeg)
test/e2e-nuvem/exclusao-conta.sh homolog
test/e2e-nuvem/expiracoes.sh homolog
```
