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
- `npm run test:integracao`: Postgres, Redis e MiniStack com Testcontainers (Docker ligado), incluindo o POST real no S3 e o
  formulário adulterado;
- `npm run test:contratos`: exemplos e schemas de `contratos/`;
- `npm run db:schema`: regenera `db/schema.sql` a partir do `prisma/schema.prisma`.
