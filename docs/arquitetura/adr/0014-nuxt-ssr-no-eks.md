# 0014 — Nuxt em SSR no EKS, com BFF

**Status:** aceita

## Contexto

O usuário final precisa de uma página para enviar vídeos e baixar os zips. Um site estático exigiria CloudFront, que não está confirmado no Learner Lab, e deixaria o token no JavaScript do navegador.

## Decisão

- **Nuxt 4 em SSR** rodando no EKS como os serviços (imagem e CD iguais), servido pela rota `$default` do gateway.
- **BFF** nas rotas de servidor `/bff/*`: o login grava o JWT no cookie `fiapx_sessao` (`httpOnly`, `sameSite=lax`, `secure` em produção), e as chamadas seguem para auth e video **por dentro do cluster**, com `Authorization: Bearer` e `x-correlation-id`.
- O navegador só fala com o Nuxt e, no envio do vídeo, direto com o S3 (POST pré-assinado).
- CSP, HSTS e cabeçalhos de segurança no servidor Nuxt.

## Alternativas

- **Site estático no S3 + CloudFront:** CloudFront não confirmado no Lab, e o token ficaria exposto ao JavaScript.
- **SPA chamando `/api` direto:** mesma exposição do token.

## Consequências

- As rotas `/api/*` continuam expostas pelo gateway (com o authorizer) para o Swagger, a collection e o teste de carga.
- A web escala por HPA (2 a 4 réplicas), como as APIs.
- Testes: Vitest com `@nuxt/test-utils` (componentes e BFF) e Playwright no fluxo completo contra o ambiente local.

## Implementação

- [`hck-fiapx-web/server/routes/bff/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/tree/main/server/routes/bff), [`server/utils/sessao.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/server/utils/sessao.ts), [`server/plugins/csp.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/server/plugins/csp.ts)
- [`hck-fiapx-web/k8s/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/tree/main/k8s), [`e2e/fluxo-principal.spec.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-web/blob/main/e2e/fluxo-principal.spec.ts)
