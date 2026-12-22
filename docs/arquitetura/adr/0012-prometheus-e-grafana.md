# 0012 — Prometheus e Grafana

**Status:** aceita

## Contexto

É preciso enxergar a fila crescendo, os pods do processor escalando, a taxa de falha e as DLQs, e ser avisado quando algo para. O enunciado sugere Prometheus e Grafana, e o projeto não abre conta externa (Grafana Cloud, New Relic).

## Decisão

- **kube-prometheus-stack** no namespace `monitoramento`. Cada serviço expõe `/metrics` (`prom-client`) e tem um `ServiceMonitor`.
- Métricas de aplicação: transições e vídeos por status (video), duração, frames e resultado do processamento (processor), notificações por resultado (notification) e profundidade das filas (`fiapx_fila_mensagens`, lida pelo video-service com `GetQueueAttributes`, uma réplica por vez).
- Dashboard **"Processamento de vídeos"** publicado por ConfigMap e quatro alertas em `PrometheusRule`: DLQ com mensagem, taxa de falha acima de 20%, fila parada e processor sem réplica em prod.
- Logs JSON (pino) com `correlacaoId` e sem dado pessoal.

## Alternativas

- **CloudWatch para tudo:** depende das permissões do Lab; fica só a idade da mensagem mais antiga, como métrica opcional.
- **New Relic:** conta externa.

## Consequências

- `/metrics` não é exposto pela borda: o ingress responde 404.
- O Grafana é acessado por port-forward, com a senha no SSM.
- Sem agregador de logs: eles são lidos com `kubectl logs`, filtrando pelo `correlacaoId`.

## Implementação

- [`hck-fiapx-infra-k8s/observabilidade/`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/tree/main/observabilidade) (dashboard, alertas e runbook), [`addons.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/addons.tf)
- [`src/common/metrics/`](../../../src/common/metrics/) (métricas do video-service, incluindo as filas), [`k8s/base/servicemonitor.yaml`](../../../k8s/base/servicemonitor.yaml)
