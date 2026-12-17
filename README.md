# hck-fiapx-video-service

API de vídeos do FIAP X: registra o vídeo e devolve o POST pré-assinado para o upload direto no S3, acompanha o status
pelos eventos de upload e de processamento, lista os vídeos do usuário e devolve o link do zip.

Também é a fonte do contrato de eventos entre os serviços (`contratos/`): os outros repositórios guardam uma cópia idêntica,
e o CI deles compara com a deste.

## Rodar local

```bash
npm ci
npm run dev:up            # Postgres, Redis, MiniStack e Mailpit
npm run aws:local         # tópicos, filas e bucket no MiniStack
cp .env.example .env
npm run start:dev         # http://localhost:3002/health
```

## Testes

- `npm run test:cov`: unitários e BDD (`test/bdd/features`), cobertura mínima de 80%;
- `npm run test:integracao`: Postgres, Redis e MiniStack com Testcontainers (Docker ligado);
- `npm run test:contratos`: exemplos e schemas de `contratos/`.
