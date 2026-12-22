# 0015 — Infraestrutura sem conta fixa e credenciais da organização

**Status:** aceita

## Contexto

O ambiente pode rodar no Lab de qualquer pessoa do grupo, e as credenciais do Academy mudam a cada sessão. Na fase anterior, o nome do bucket de state tinha a conta escrita no código (trocar de conta exigiu PR em vários repositórios), e as credenciais eram gravadas repositório por repositório, com uma falha silenciosa quando um token não foi gravado.

## Decisão

- Infraestrutura própria do FIAP X, com nomes `hck-fiapx-*`, isolada do que existia antes.
- **Nenhum id de conta no repositório:** o bucket de state `hck-fiapx-tfstate-<conta>` é calculado em tempo de execução (`aws sts get-caller-identity`) e criado se não existir; o bucket de vídeos leva a conta no sufixo pelo mesmo caminho.
- **Credenciais da organização:** os secrets `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` e `AWS_SESSION_TOKEN` e a variável `AWS_ACCOUNT_ID` ficam na organização do GitHub, visíveis para todos os repositórios.
- Um script (`aws-refresh.sh` e `.ps1`) lê o bloco do "AWS Details", **valida com o STS antes de gravar qualquer coisa**, grava o perfil local e os secrets da organização, avisa se a conta mudou e confere no fim que os secrets foram atualizados.
- `subir-tudo.sh` recria o ambiente inteiro numa conta nova, na ordem, disparando os CDs; `derrubar-tudo.sh` desfaz.

## Alternativas

- **Conta e bucket fixos no código:** cada troca de Lab vira PR em vários repositórios.
- **Secrets por repositório:** 24 gravações a cada sessão do Lab e o risco de esquecer uma.

## Consequências

- Trocar de conta é rodar o `aws-refresh` e, se a conta for nova, o `subir-tudo.sh`.
- Os workflows com AWS só rodam com `AWS_HABILITADO = true`.
- Os segredos dos serviços (URLs de banco, chave JWT) vêm do SSM e são montados pelo CD; nada sensível fica no Git.

## Implementação

- [`hck-fiapx-infra-k8s/scripts/backend.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/scripts/backend.sh), [`garantir-bucket-state.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/scripts/garantir-bucket-state.sh), [`aws-refresh.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/scripts/aws-refresh.sh), [`aws-refresh.ps1`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-k8s/blob/main/scripts/aws-refresh.ps1)
- [`hck-fiapx-infra-db/scripts/subir-tudo.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/scripts/subir-tudo.sh), [`derrubar-tudo.sh`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/scripts/derrubar-tudo.sh)
- [`cd-servico-k8s.yml`](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/.github/blob/main/.github/workflows/cd-servico-k8s.yml) (Secret montado a partir do SSM)
