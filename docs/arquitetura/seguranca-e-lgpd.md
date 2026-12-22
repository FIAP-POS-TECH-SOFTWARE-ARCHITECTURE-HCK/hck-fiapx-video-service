# Segurança e LGPD

Como o FIAP X trata dados pessoais e onde cada cuidado está implementado. A revisão das superfícies contra o OWASP Top 10 está em [revisao-owasp.md](revisao-owasp.md).

## Dados pessoais tratados

| Dado | Onde fica | Para quê |
| --- | --- | --- |
| Nome | banco do auth; cópia no registro do vídeo (para o e-mail de aviso) | identificar a pessoa na interface e no e-mail |
| E-mail | banco do auth; cópia no registro do vídeo | login e aviso de vídeo pronto ou com falha |
| Hash da senha (argon2id) | banco do auth | autenticação; a senha em si nunca é guardada |
| Vídeos enviados (podem conter imagem de pessoas) | S3, `uploads/<usuarioId>/` | extrair os frames pedidos |
| Frames em `.zip` | S3, `zips/<usuarioId>/` | entrega do resultado |

Nada além disso é coletado: sem telefone, documento, localização ou IP guardado em banco. O histórico de notificações não tem e-mail nem nome, só o identificador do usuário e do evento.

**Base legal:** execução de contrato (LGPD, art. 7º, V). A pessoa cria a conta e envia o vídeo para que o sistema extraia os frames; cada dado acima é necessário para esse serviço.

## Princípios do art. 6º

| Princípio | Como o sistema atende | Evidência |
| --- | --- | --- |
| **Finalidade** | Os dados servem só para autenticar, processar o vídeo e avisar o resultado. Não há uso para marketing, perfil ou venda | este documento; contratos de eventos em `contratos/` (nenhum evento leva dado além do necessário) |
| **Adequação** | O tratamento corresponde ao que a pessoa pediu: o vídeo vira frames e o e-mail é usado só para o aviso daquele vídeo | `hck-fiapx-notification-service/src/notificacoes/templates/` |
| **Necessidade** | Coleta mínima (nome, e-mail, senha, vídeo). O original é apagado ao fim do processamento; o zip dura 7 dias. O histórico de notificação não guarda e-mail | `hck-fiapx-processor/src/processamento/processar-video.use-case.ts` (apaga o original), `hck-fiapx-infra-k8s/s3.tf` (lifecycle), `hck-fiapx-infra-db/dynamodb.tf` (TTL), `hck-fiapx-infra-k8s/gateway/api.tf` (log de acesso sem IP) |
| **Livre acesso** | A pessoa consulta os próprios dados e vídeos a qualquer momento | `GET /api/auth/me`, `GET /api/videos`, página "Conta" da web |
| **Qualidade dos dados** | E-mail validado e normalizado no cadastro; status do vídeo atualizado por eventos, com o motivo da falha visível | `hck-fiapx-auth-service/src/modules/usuarios/domain/email.ts`, lista de vídeos da web |
| **Transparência** | A interface mostra o status de cada vídeo, o motivo da falha e avisa na exclusão da conta o que será apagado | `hck-fiapx-web/app/pages/conta.vue`, `hck-fiapx-web/app/pages/videos.vue` |
| **Segurança** | TLS na borda e HSTS; S3 e RDS criptografados; bucket privado; JWT RS256; argon2id; URLs pré-assinadas curtas; cabeçalhos de segurança e CSP | [revisao-owasp.md](revisao-owasp.md) (A02, A05, A07) |
| **Prevenção** | Check de segurança em todo PR (`npm audit` e `trivy`); logs sem dado pessoal; limites de tamanho, duração e recursos contra abuso; alertas de DLQ e falhas | `.github/.github/workflows/ci-servico-node.yml`, `hck-fiapx-*/src/common/logging/logger.module.ts`, `hck-fiapx-infra-k8s/observabilidade/` |
| **Não discriminação** | Nenhuma decisão automatizada sobre a pessoa; o vídeo é tratado só como arquivo (frames por tempo), sem reconhecimento facial ou análise de conteúdo | `hck-fiapx-processor/src/processamento/` |
| **Responsabilização e prestação de contas** | Controles documentados com evidência; testes automatizados e de ponta a ponta provam a exclusão e as expirações; logs com `correlacaoId` permitem reconstituir cada tratamento | este documento, `test/e2e-nuvem/` |

## Ciclo de vida dos dados

```mermaid
flowchart LR
    A[Cadastro<br/>nome, e-mail, hash] --> B[Envio do vídeo<br/>uploads/usuarioId/]
    B --> C[Processamento<br/>frames em memória e disco do pod]
    C --> D[Zip<br/>zips/usuarioId/]
    C -->|fim do processamento| E[Original apagado]
    D -->|7 dias| F[Zip apagado]
    A -->|exclusão da conta| G[Tudo apagado:<br/>conta, vídeos, originais, zips, cache]
```

| Dado | Retenção | Como é apagado |
| --- | --- | --- |
| Vídeo original | até o fim do processamento; no máximo 2 dias | o processor apaga ao terminar; lifecycle do S3 (`uploads/`, 2 dias) para o que sobrar |
| Arquivos temporários (vídeo baixado e frames) | durante o processamento | `emptyDir` do pod, apagado ao fim de cada vídeo |
| Zip dos frames | 7 dias | lifecycle do S3 (`zips/`, 7 dias) ou exclusão do vídeo |
| Registro do vídeo (com nome e e-mail copiados) | até a pessoa excluir o vídeo ou a conta | `DELETE /api/videos/:id` ou `UsuarioExcluido` |
| Vídeo registrado sem upload | vira `EXPIRADO` depois de 60 min; o registro some com a conta | job de expiração do video-service |
| Histórico de notificação (sem e-mail) | 30 dias | TTL do DynamoDB (`expiraEm`) |
| Conta | até a pessoa excluir | `DELETE /api/auth/me` |
| Logs dos serviços | retenção do cluster; sem dado pessoal | campos pessoais redigidos pelo logger |
| Log de acesso do API Gateway | retenção do CloudWatch; sem IP, user agent e cabeçalhos | `hck-fiapx-infra-k8s/gateway/api.tf` |

## Direitos do titular (art. 18)

| Direito | Como é atendido |
| --- | --- |
| Confirmação e acesso | `GET /api/auth/me` (nome e e-mail) e `GET /api/videos` (vídeos e status), também pela web |
| Eliminação | `DELETE /api/auth/me`: o auth apaga a conta e publica `UsuarioExcluido`; o video-service apaga registros, originais, zips e cache. Se um vídeo ainda estiver em processamento, o zip gerado depois é apagado quando o resultado chega. Provado por `test/e2e-nuvem/exclusao-conta.sh` |
| Eliminação parcial | `DELETE /api/videos/:id` apaga um vídeo e o zip dele |
| Correção | não há edição de nome ou e-mail; hoje a pessoa exclui a conta e cria outra (ver abaixo) |
| Portabilidade | o próprio resultado (zip dos frames) é baixado pela pessoa; não há exportação dos dados da conta |

## O que ficaria para uma versão de produção

- **Encarregado (DPO)** nomeado, com canal de contato publicado.
- **Termo de uso e aviso de privacidade** aceitos no cadastro, com versão registrada.
- **Correção de dados** (editar nome e e-mail, com confirmação do novo e-mail) e **exportação** dos dados da conta.
- **Criptografia por usuário** dos vídeos (chave KMS por titular), para que a exclusão da chave torne qualquer cópia ilegível.
- **Anonimização dos logs de acesso do ingress-nginx**, que no formato padrão registram o IP de origem (o log de acesso do API Gateway já sai sem IP, user agent e cabeçalhos).
- **Registro das operações de tratamento** (art. 37) e **relatório de impacto** (art. 38), por envolver imagem de pessoas.
- **Plano de resposta a incidentes** com comunicação à ANPD e aos titulares (art. 48).
