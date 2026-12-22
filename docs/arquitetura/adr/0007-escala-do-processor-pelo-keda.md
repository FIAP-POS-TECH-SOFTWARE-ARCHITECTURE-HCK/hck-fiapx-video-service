# 0007 — Escala do processor pelo KEDA, pela profundidade da fila

**Status:** aceita. A leitura da fila pelo KEDA com a credencial do node se confirma na subida do ambiente na AWS; o fallback está descrito abaixo.

## Contexto

O ffmpeg é pesado em CPU e um vídeo leva de segundos a minutos. A demanda real é o número de vídeos esperando, não o uso de CPU do momento: um HPA por CPU reage tarde e não sobe pods quando a fila cresce com os pods ociosos.

## Decisão

- **KEDA** com o scaler `aws-sqs-queue` na fila `hck-fiapx-processamento-<env>`, `queueLength: 1` (um pod por mensagem, contando as que estão em processamento) e consulta a cada 15 s.
- De 0 a 5 pods em homolog e de 1 a 10 em prod, com `cooldownPeriod` de 120 s.
- **Um vídeo por pod por vez**, com requests e limites de CPU (1 e 2), memória (1 e 2 GiB) e disco temporário (4 e 8 GiB).
- O cluster-autoscaler sobe nodes (de 2 a 5) quando os pods não cabem.
- O scaler lê a fila com a credencial do operator do KEDA (`podIdentity.provider: aws` sem `roleArn`), que vem da `LabRole` pelo IMDS do node.

## Alternativas

- **HPA por CPU:** não enxerga a fila. Fica como fallback (mínimo 2 réplicas) se o KEDA não conseguir ler a SQS no Lab.
- **Vários vídeos por pod:** uso de recursos imprevisível e um vídeo pesado afetando os outros.

## Consequências

- Homolog fica com zero pods do processor quando não há trabalho.
- O primeiro vídeo depois de um período ocioso espera o pod subir (dezenas de segundos).
- Se o operator não tiver credencial sem IRSA, as opções são `identityOwner: operator` na trigger ou o HPA por CPU.
- O desligamento espera o vídeo atual (`terminationGracePeriodSeconds: 900`) antes de devolver a mensagem.

## Implementação

- [`hck-fiapx-processor/k8s/base/scaledobject.yaml`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/k8s/base/scaledobject.yaml) e os overlays de [homolog](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/k8s/overlays/homolog/kustomization.yaml) e [prod](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-processor/blob/main/k8s/overlays/prod/kustomization.yaml)
- KEDA e cluster-autoscaler em [`hck-fiapx-infra-k8s/addons.tf`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/addons.tf)
- teste no cluster: [`hck-fiapx-infra-k8s/test/verificar-keda.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/test/verificar-keda.sh)
