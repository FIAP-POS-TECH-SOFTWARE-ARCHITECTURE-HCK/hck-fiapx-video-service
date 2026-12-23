# Preparação da demo

`preparar-demo.sh <homolog|prod>` deixa o ambiente pronto para a gravação do vídeo de entrega, sem precisar digitar
comandos durante a gravação. A demo é gravada em **prod**, onde o processor nunca fica com 0 pods (`minReplicaCount 1`).

```bash
scripts/demo/preparar-demo.sh prod
```

O script segue esta ordem e para no primeiro problema:

1. `kubectl get nodes`: se algum node não estiver `Ready`, imprime o `aws ec2 reboot-instances` com os ids das instâncias
   e para. O script não reinicia nada sozinho.
2. Smoke da borda (`hck-fiapx-infra-k8s/gateway/test/smoke.sh`, do clone ao lado deste repositório).
3. Usuário `demo@fiapx.local`. O repositório não traz senha nenhuma. Na primeira rodada, o script sorteia uma
   senha, cadastra o usuário e grava a senha em `scripts/demo/.senha-demo`, um arquivo criado na sua máquina e
   ignorado pelo git. Nas rodadas seguintes, ele lê esse arquivo e reaproveita a conta. A senha não aparece na
   tela; para entrar na web com o usuário de demo, use `cat scripts/demo/.senha-demo`. Se o arquivo se perder
   com a conta já criada, não há como recuperar a senha. O script para e mostra o comando para usar outro e-mail
   (`EMAIL_DEMO=demo2@fiapx.local`).
4. Arquivos em `scripts/demo/arquivos/` (ver o [README da pasta](arquivos/README.md)) e os vídeos do teste de carga em
   `scripts/carga/videos/` (20 em homolog e 50 em prod; o script só gera se faltar algum).
5. Um vídeo de aquecimento de 10 s, enviado por um usuário descartável. O script espera ele chegar a `CONCLUIDO` e
   depois apaga esse usuário. Assim a lista do usuário de demo fica vazia para a gravação.
6. Port-forwards em segundo plano: Grafana em `http://localhost:3005` e o Mailpit do ambiente em
   `http://localhost:8025`. Os PIDs ficam em `scripts/demo/.port-forwards.pid`. Se você rodar o script de novo, ele
   troca os port-forwards antigos pelos novos.
7. Por fim, imprime as URLs e o comando do k6 pronto para colar.

Precisa de `curl`, `node`, `ffmpeg`, `aws` e `kubectl` com acesso ao cluster (depois do `aws-refresh`). O `BASE_URL`
vem do SSM (`/fiapx/<ambiente>/web-url`). Para trocar o endereço ou as pastas, use as variáveis listadas no cabeçalho
do script.

## Teste sem cluster

```bash
bash scripts/demo/test/preparar-demo.test.sh
```

O teste usa um `kubectl` e um smoke falsos e o gateway falso do teste de carga (`scripts/carga/mock/gateway-mock.js`).
Ele cobre estes cenários:

- caminho feliz em prod;
- segunda rodada, com a conta de demo já criada;
- arquivo de senha perdido com a conta já criada, e a troca de e-mail com `EMAIL_DEMO`;
- homolog;
- node fora do ar;
- smoke com falha;
- aquecimento que termina em `FALHOU`;
- ambiente inválido.

Leva cerca de 1 min, por causa do ffmpeg.
