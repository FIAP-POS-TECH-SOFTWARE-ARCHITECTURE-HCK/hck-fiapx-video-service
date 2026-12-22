# Antes e depois

Comparação entre o projeto base (o protótipo em Go que acompanha o enunciado) e o FIAP X como está hoje. Visão geral em [visao-geral.md](visao-geral.md).

## O que mudou

| Aspecto | Projeto base (`main.go`) | FIAP X | Por quê |
| --- | --- | --- | --- |
| **Código** | Um arquivo Go 1.21 + Gin, sem camadas e sem testes | Quatro serviços NestJS/TypeScript e uma web Nuxt, cada um em camadas (domínio, aplicação, infraestrutura, apresentação), com testes unitários, BDD, integração e e2e | Cada peça escala e falha sozinha; a stack é a do time, com os mesmos padrões de teste, Sonar e CI ([ADR 0002](adr/0002-nestjs-e-typescript.md), [ADR 0003](adr/0003-quatro-servicos-e-uma-web.md)) |
| **Upload** | `POST /upload` multipart; o arquivo passa pelo servidor e é gravado em `uploads/` no disco local | `POST /api/videos` só registra e devolve um POST pré-assinado; o navegador envia direto ao S3, com tamanho máximo (500 MB), chave e `Content-Type` fixados na assinatura | O vídeo não ocupa memória nem banda das APIs e não esbarra no limite de payload do gateway; o upload aguenta pico ([ADR 0004](adr/0004-upload-direto-no-s3.md)) |
| **Processamento** | Síncrono, dentro da requisição HTTP: `ffmpeg -vf fps=1` e zip em `outputs/` antes de responder | Assíncrono: o evento do S3 entra numa fila SQS, e o processor (1 vídeo por pod, KEDA escala pela fila) valida com ffprobe, extrai os frames e grava o zip em streaming no S3 | Vários vídeos ao mesmo tempo, nada perdido em pico, vídeo longo não derruba requisição ([ADR 0005](adr/0005-evento-do-s3-como-gatilho.md), [ADR 0007](adr/0007-escala-do-processor-pelo-keda.md), [ADR 0008](adr/0008-heartbeat-e-idempotencia.md)) |
| **Status** | `GET /api/status` lista todos os zips do disco, de qualquer pessoa; não há estado de "em processamento" nem de erro | `GET /api/videos` lista só os vídeos do dono do token, com status `AGUARDANDO_UPLOAD`, `NA_FILA`, `PROCESSANDO`, `CONCLUIDO`, `FALHOU` ou `EXPIRADO` e o motivo da falha; cache Redis de 30 s | A pessoa acompanha os próprios vídeos e vê por que um falhou; o cache segura o polling de 5 s da tela |
| **Download** | `GET /download/:filename` serve qualquer arquivo de `outputs/` a quem souber o nome | `GET /api/videos/:id/download` confere o dono e devolve um GET pré-assinado de 5 min para `zips/<usuarioId>/<videoId>.zip` | Só o dono baixa; o arquivo sai do S3, não do pod |
| **Erros** | Mensagem na resposta do upload (com a saída do ffmpeg); nada é avisado depois | `VideoFalhou` com código (`FORMATO_INVALIDO`, `SEM_FRAMES`, `ERRO_FFMPEG`, `VIDEO_MUITO_LONGO`, `ESGOTOU_TENTATIVAS`) e motivo legível; e-mail ao usuário pelo notification-service | Requisito de notificar em caso de erro; a pessoa não precisa ficar com a tela aberta ([ADR 0011](adr/0011-mailpit-para-e-mail.md)) |
| **Segurança** | Nenhuma: sem login, CORS `*` | Cadastro e login (argon2id, limite de tentativas), JWT RS256 validado no gateway e nos serviços, bucket privado, cookie `httpOnly` na web, CSP e HSTS, check de vulnerabilidades em todo PR | Acesso por usuário e senha e dados pessoais protegidos ([ADR 0009](adr/0009-jwt-rs256-com-jwks.md), [seguranca-e-lgpd.md](seguranca-e-lgpd.md), [revisao-owasp.md](revisao-owasp.md)) |
| **Persistência** | Só o disco do container: um reinício apaga uploads e zips | RDS PostgreSQL (usuários e vídeos), DynamoDB (notificações), S3 (vídeos e zips com lifecycle), Redis (cache) | Dados sobrevivem a reinícios e a réplicas; cada serviço tem o próprio banco ([ADR 0010](adr/0010-postgres-redis-e-dynamodb.md)) |
| **Front** | HTML embutido no Go: um formulário de upload e a lista de zips | Nuxt 4 em SSR: cadastro, login, envio de vários arquivos com progresso por arquivo, lista com status atualizada a cada 5 s, download, exclusão de vídeo e de conta | É o que o usuário final usa para enviar e baixar ([ADR 0014](adr/0014-nuxt-ssr-no-eks.md)) |
| **Deploy** | Dockerfile "sem boas práticas": `go run` em `golang:1.21-alpine`, código-fonte inteiro na imagem, root | Dockerfile multi-stage (`node:22-alpine`, só `dist` e dependências de produção, usuário `node`, sem npm na imagem final), EKS com HPA/KEDA, probes e limites, CI/CD por ambiente, infraestrutura em Terraform | Imagem menor e sem ferramentas desnecessárias, deploy reprodutível em qualquer conta do Lab ([ADR 0001](adr/0001-aws-academy-com-eks.md), [ADR 0015](adr/0015-infra-sem-conta-fixa.md)) |
| **Operação** | `fmt.Printf` no console | Logs JSON com `correlacaoId`, métricas Prometheus, dashboard Grafana e alertas | Ver a fila, os pods escalando e as falhas ([ADR 0012](adr/0012-prometheus-e-grafana.md)) |

## O que se manteve

A regra de negócio do protótipo foi preservada:

- **1 frame por segundo**, com o mesmo filtro do ffmpeg (`-vf fps=1`);
- frames em **PNG**, com os mesmos nomes (`frame_0001.png`, `frame_0002.png`…), na raiz do zip;
- zip com compressão **Deflate**;
- as mesmas **extensões aceitas**: `.mp4`, `.avi`, `.mov`, `.mkv`, `.wmv`, `.flv`, `.webm`.

Onde está no código: [extensoes.ts](../../src/modules/videos/domain/extensoes.ts) (extensões, conferidas no registro), [`extrator-frames.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/src/processamento/extrator-frames.ts) (ffmpeg e nomes dos frames) e [`empacotador-zip.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/src/processamento/empacotador-zip.ts) (zip).
