# 0002 — NestJS e TypeScript no lugar do Go

**Status:** aceita

## Contexto

O projeto base é um único `main.go` (Go 1.21 + Gin). O time trabalha em TypeScript e já tem, de fases anteriores, padrões de Clean Architecture, testes BDD, Sonar e CI para NestJS.

## Decisão

TypeScript em tudo: NestJS 11 nos quatro serviços (Prisma 6 nos que usam PostgreSQL), Nuxt 4 na web. O Go do projeto base vira só referência de comportamento (1 frame por segundo, PNG, nomes dos frames, extensões aceitas).

## Alternativas

- **Manter Go no processador:** a parte pesada é o ffmpeg, não a linguagem, e um segundo ecossistema dobraria os templates de teste, Sonar e CI.

## Consequências

- Um só workflow de CI reutilizável para todos os serviços.
- O processor chama o ffmpeg como processo externo (a imagem traz o binário), então a linguagem não pesa no desempenho.
- Cada serviço segue as camadas `domain`, `application`, `infrastructure` e `presentation`, e o domínio é testável sem infraestrutura.

## Implementação

- [`src/modules/videos/`](../../../src/modules/videos/) (camadas do video-service)
- [`hck-fiapx-processor/src/processamento/extrator-frames.ts`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/src/processamento/extrator-frames.ts)
- [`.github/workflows/ci-servico-node.yml`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/.github/blob/main/.github/workflows/ci-servico-node.yml) (CI comum)
