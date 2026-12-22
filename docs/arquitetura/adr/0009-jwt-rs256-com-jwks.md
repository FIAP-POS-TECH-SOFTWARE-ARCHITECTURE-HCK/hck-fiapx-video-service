# 0009 — Autenticação própria com JWT RS256 e JWKS

**Status:** aceita. O JWT authorizer do gateway se confirma na subida do ambiente na AWS; o fallback já está implementado.

## Contexto

O enunciado pede acesso por usuário e senha implementado no sistema. O Cognito pode não estar liberado na `LabRole`. O JWT authorizer nativo do API Gateway HTTP API só aceita tokens assinados com chave assimétrica, com o issuer publicando as chaves (JWKS), e um Lambda authorizer exigiria mais um repositório e mais um deploy.

## Decisão

- `hck-fiapx-auth-service` próprio: cadastro, login com senha em **argon2id**, limite de 5 tentativas por minuto por IP + e-mail, exclusão de conta.
- Token **JWT RS256** de 1 h, com `iss` = URL do gateway com `/api/auth`, `aud` = `fiapx-api`, `sub`, `email` e `nome`; `kid` derivado da chave pública.
- Chave pública em `/api/auth/.well-known/jwks.json` e `openid-configuration` com o issuer. A chave privada fica no SSM (SecureString), gerada pelo Terraform.
- O **gateway valida o token** nas rotas de `/api/videos` (JWT authorizer), e o **video-service valida de novo** (`jose`, JWKS pelo Service do cluster, tolerância de 30 s).

## Alternativas

- **Cognito:** pode estar bloqueado no Academy e tira do sistema a parte que o enunciado pede.
- **HS256 com segredo compartilhado:** o authorizer nativo não aceita, e o segredo teria de estar em todos os serviços.
- **Lambda authorizer:** mais um artefato para construir e implantar.

## Consequências

- Se o authorizer não aceitar o issuer no Lab, `authorizer_jwt = false` no gateway volta ao fallback: o gateway só roteia e o video-service, que já valida o token, continua protegendo as rotas.
- Rotação de chave está fora de escopo (uma chave por ambiente).
- A web nunca expõe o token ao JavaScript: guarda em cookie `httpOnly` ([0014](0014-nuxt-ssr-no-eks.md)).

## Implementação

- [`hck-fiapx-auth-service/src/modules/usuarios/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/tree/main/src/modules/usuarios): [`emissor-token.jose.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/src/modules/usuarios/infrastructure/emissor-token.jose.ts), [`hash-senha.argon2.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/src/modules/usuarios/infrastructure/hash-senha.argon2.ts), [`limite-login.guard.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/src/modules/usuarios/presentation/limite-login.guard.ts), [`well-known.controller.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-auth-service/blob/main/src/modules/usuarios/presentation/well-known.controller.ts)
- [`src/common/auth/jwt.guard.ts`](../../../src/common/auth/jwt.guard.ts) (validação no video-service)
- [`hck-fiapx-infra-k8s/gateway/authorizer.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/gateway/authorizer.tf); chave em [`hck-fiapx-infra-db/jwt.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/jwt.tf)
