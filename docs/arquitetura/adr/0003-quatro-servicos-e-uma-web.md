# 0003 — Quatro serviços e uma página web

**Status:** aceita

## Contexto

O sistema tem partes com perfis de carga e de falha muito diferentes: login e cadastro (rápidos, sensíveis), registro e status dos vídeos (leitura frequente), processamento (CPU pesada, minutos por vídeo) e envio de e-mail (depende de um SMTP). O usuário final precisa de uma interface para enviar e baixar.

## Decisão

Quatro serviços, cada um com repositório, imagem, dados e pipeline próprios, e uma web:

| Repositório | Responsabilidade |
| --- | --- |
| `hck-fiapx-auth-service` | usuários, login, JWT |
| `hck-fiapx-video-service` | vídeos, status, URLs pré-assinadas |
| `hck-fiapx-processor` | ffmpeg e zip (worker, sem HTTP público) |
| `hck-fiapx-notification-service` | e-mail do resultado |
| `hck-fiapx-web` | páginas e BFF |

Os serviços conversam por eventos (SNS/SQS) e não leem o banco um do outro. Não há biblioteca compartilhada: o contrato de eventos (JSON Schemas e exemplos em `contratos/`) fica neste repositório e é copiado nos outros, e o CI de cada um compara a cópia com a fonte.

## Alternativas

- **Dois serviços (API modular e worker):** menos peças, mas a API de vídeos ficaria acoplada ao e-mail e a autenticação escalaria junto com a listagem.
- **Pacote npm com os contratos:** acopla as versões dos serviços e exige um registro de pacotes.

## Consequências

- O processor escala pela fila sem arrastar a API; uma queda do SMTP não afeta upload nem status.
- Mais repositórios e pipelines para manter, o que os workflows reutilizáveis da organização compensam.
- Mudar o contrato exige PR na fonte e cópia nos outros repositórios; o job `contrato` do CI pega qualquer divergência.

## Implementação

- [`contratos/`](../../../contratos/) e [`src/contratos/`](../../../src/contratos/) (teste dos schemas contra os exemplos)
- job `contrato` em [`ci-servico-node.yml`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/.github/blob/main/.github/workflows/ci-servico-node.yml)
