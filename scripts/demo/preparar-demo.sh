#!/usr/bin/env bash
# Deixa um ambiente pronto para gravar a demo, sem digitar comando durante a gravação:
#   1. nodes do cluster Ready (se algum estiver fora, imprime o reboot e para) e smoke da borda;
#   2. usuário demo@fiapx.local: na primeira rodada o script sorteia uma senha, cadastra o usuário e grava a
#      senha em scripts/demo/.senha-demo (criado aqui, no .gitignore); nas rodadas seguintes reaproveita
#      esse arquivo. Para entrar na web com o usuário: cat scripts/demo/.senha-demo
#   3. arquivos da demo: 3 vídeos de 30 s, 1 de 2 min e um documento.mp4 que não é vídeo,
#      mais os vídeos do teste de carga (20 em homolog, 50 em prod);
#   4. 1 vídeo de aquecimento com um usuário descartável, até CONCLUIDO (o usuário é apagado no fim);
#   5. port-forwards do Grafana (3005) e do Mailpit do ambiente (8025) em segundo plano;
#   6. o comando do k6 pronto para colar.
#
# Uso: scripts/demo/preparar-demo.sh <homolog|prod>
# Precisa de curl, node, ffmpeg, kubectl (com acesso ao cluster), aws e o clone do
# hck-fiapx-infra-k8s ao lado deste repositório (smoke em gateway/test/smoke.sh).
# Variáveis: BASE_URL (senão vem do SSM /fiapx/<ambiente>/web-url), SMOKE, KUBECTL,
# EMAIL_DEMO (demo@fiapx.local), PASTA_ARQUIVOS, PASTA_CARGA, ARQUIVO_SENHA, ARQUIVO_PIDS, QUANTIDADE_CARGA,
# INTERVALO_S (5), ESPERA_AQUECIMENTO_S (300).
set -uo pipefail

AMBIENTE="${1:-}"
case "$AMBIENTE" in
homolog) QUANTIDADE_K6=20 ;;
prod) QUANTIDADE_K6=50 ;;
*)
	echo "uso: $(basename "$0") <homolog|prod>" >&2
	exit 2
	;;
esac

AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
KUBECTL="${KUBECTL:-kubectl}"
SMOKE="${SMOKE:-$RAIZ/../hck-fiapx-infra-k8s/gateway/test/smoke.sh}"
PASTA_ARQUIVOS="${PASTA_ARQUIVOS:-$AQUI/arquivos}"
PASTA_CARGA="${PASTA_CARGA:-$RAIZ/scripts/carga/videos}"
ARQUIVO_SENHA="${ARQUIVO_SENHA:-$AQUI/.senha-demo}"
ARQUIVO_PIDS="${ARQUIVO_PIDS:-$AQUI/.port-forwards.pid}"
QUANTIDADE_CARGA="${QUANTIDADE_CARGA:-$QUANTIDADE_K6}"
INTERVALO_S="${INTERVALO_S:-5}"
ESPERA_AQUECIMENTO_S="${ESPERA_AQUECIMENTO_S:-300}"
GERAR_VIDEOS="$RAIZ/scripts/carga/gerar-videos.sh"
EMAIL_DEMO="${EMAIL_DEMO:-demo@fiapx.local}"
INICIO=$SECONDS

TMP="$(mktemp -d)"
TOKEN_AQUECIMENTO=""
encerrar() {
	if [ -n "$TOKEN_AQUECIMENTO" ]; then
		curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN_AQUECIMENTO" "$BASE_URL/api/auth/me" || true
	fi
	rm -rf "$TMP"
}
trap encerrar EXIT

etapa() { printf '\n# %s\n' "$1"; }
erro() {
	printf 'ERRO: %s\n' "$1" >&2
	exit 1
}

# req <método> <caminho> [curl args...] → status; corpo em $TMP/corpo
req() {
	local metodo="$1" caminho="$2"
	shift 2
	curl -s -o "$TMP/corpo" -w '%{http_code}' -X "$metodo" "$@" "$BASE_URL$caminho"
}
# campo <expressão js sobre j> < corpo
campo() {
	node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{try{const j=JSON.parse(t);const v=('"$1"');console.log(v===undefined||v===null?"":typeof v==="string"?v:JSON.stringify(v))}catch{console.log("")}})'
}
# json chave=valor ... → objeto JSON (montado pelo node, por causa de acentos e aspas)
json() {
	node -e 'const o={};for(const a of process.argv.slice(1)){const i=a.indexOf("=");const v=a.slice(i+1);o[a.slice(0,i)]=/^\d+$/.test(v)?Number(v):v}console.log(JSON.stringify(o))' "$@"
}
# login <email> <senha> → token (vazio se falhar)
login() {
	local s
	s="$(req POST /api/auth/login -H 'content-type: application/json' --data "$(json email="$1" senha="$2")")"
	[ "$s" = "200" ] && campo j.accessToken <"$TMP/corpo"
}

echo "preparar demo: $AMBIENTE"

etapa "1. cluster e borda"
nodes="$("$KUBECTL" get nodes -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.spec.providerID}{" "}{.status.conditions[?(@.type=="Ready")].status}{"\n"}{end}' | tr -d '\r')" ||
	erro "kubectl get nodes falhou (kubeconfig do cluster? aws-refresh rodou?)"
[ -n "$nodes" ] || erro "o cluster não tem nodes"
fora="$(awk 'NF && $3 != "True" { n = split($2, p, "/"); printf "%s ", p[n] }' <<<"$nodes")"
if [ -n "$fora" ]; then
	echo "nodes fora do ar:"
	awk 'NF && $3 != "True" { print "  " $1 " (Ready=" $3 ")" }' <<<"$nodes"
	echo "reinicie e rode de novo quando voltarem (kubectl get nodes):"
	echo "  aws ec2 reboot-instances --instance-ids ${fora% }"
	exit 1
fi
echo "ok: $(grep -c . <<<"$nodes") node(s) Ready"

ssm() {
	aws ssm get-parameter --region "${AWS_REGION:-us-east-1}" --name "$1" --query Parameter.Value --output text | tr -d '\r'
}
BASE_URL="${BASE_URL:-$(ssm "/fiapx/$AMBIENTE/web-url")}"
[ -n "$BASE_URL" ] || erro "sem /fiapx/$AMBIENTE/web-url no SSM (o gateway já subiu?)"
[ -f "$SMOKE" ] || erro "smoke não encontrado em $SMOKE (clone o hck-fiapx-infra-k8s ao lado ou defina SMOKE)"
BASE_URL="$BASE_URL" bash "$SMOKE" "$AMBIENTE" || erro "smoke de $AMBIENTE falhou; a demo não segue com a borda quebrada"

etapa "2. usuário de demo"
if [ -s "$ARQUIVO_SENHA" ]; then
	SENHA_DEMO="$(tr -d '\r\n' <"$ARQUIVO_SENHA")"
else
	SENHA_DEMO="Demo-$(node -e 'console.log(require("crypto").randomBytes(9).toString("base64url"))')"
	(umask 077 && printf '%s\n' "$SENHA_DEMO" >"$ARQUIVO_SENHA")
fi
s="$(req POST /api/auth/cadastro -H 'content-type: application/json' --data "$(json nome="Demo FIAP X" email="$EMAIL_DEMO" senha="$SENHA_DEMO")")"
case "$s" in
201) echo "ok: $EMAIL_DEMO cadastrado" ;;
409) echo "ok: $EMAIL_DEMO já existia" ;;
*) erro "cadastro de $EMAIL_DEMO: status $s" ;;
esac
[ -n "$(login "$EMAIL_DEMO" "$SENHA_DEMO")" ] ||
	erro "login de $EMAIL_DEMO falhou: a conta já existe com outra senha (o $ARQUIVO_SENHA foi apagado ou é de outra conta). Recupere o arquivo ou use outro e-mail: rm -f $ARQUIVO_SENHA; EMAIL_DEMO=demo2@fiapx.local $0 $AMBIENTE"
echo "ok: login de $EMAIL_DEMO (senha em $ARQUIVO_SENHA)"

etapa "3. arquivos"
mkdir -p "$PASTA_ARQUIVOS" "$TMP/2min"
bash "$GERAR_VIDEOS" 3 30 "$PASTA_ARQUIVOS" >/dev/null || erro "falha ao gerar os vídeos de 30 s"
bash "$GERAR_VIDEOS" 1 120 "$TMP/2min" >/dev/null || erro "falha ao gerar o vídeo de 2 min"
mv "$TMP/2min/video-01.mp4" "$PASTA_ARQUIVOS/video-2min.mp4"
printf 'Este arquivo é texto com extensão .mp4: o processamento deve terminar em Falhou.\n' >"$PASTA_ARQUIVOS/documento.mp4"
existentes="$(find "$PASTA_CARGA" -maxdepth 1 -name 'video-*.mp4' 2>/dev/null | wc -l | tr -d ' ')"
if [ "$existentes" -lt "$QUANTIDADE_CARGA" ]; then
	bash "$GERAR_VIDEOS" "$QUANTIDADE_CARGA" 30 "$PASTA_CARGA" >/dev/null || erro "falha ao gerar os vídeos da carga"
fi
echo "ok: $PASTA_ARQUIVOS (video-01..03.mp4, video-2min.mp4, documento.mp4) e $QUANTIDADE_CARGA vídeos em $PASTA_CARGA"

etapa "4. aquecimento"
email_aq="aquecimento+$(date +%s)$RANDOM@fiapx.local"
senha_aq="Aq-$RANDOM-$RANDOM-$RANDOM"
s="$(req POST /api/auth/cadastro -H 'content-type: application/json' --data "$(json nome="Aquecimento" email="$email_aq" senha="$senha_aq")")"
[ "$s" = "201" ] || erro "cadastro do usuário de aquecimento: status $s"
TOKEN_AQUECIMENTO="$(login "$email_aq" "$senha_aq")"
[ -n "$TOKEN_AQUECIMENTO" ] || erro "login do usuário de aquecimento falhou"
gerar_aq="$TMP/aq"
bash "$GERAR_VIDEOS" 1 10 "$gerar_aq" >/dev/null || erro "falha ao gerar o vídeo de aquecimento"
arquivo_aq="$gerar_aq/video-01.mp4"
s="$(req POST /api/videos -H "Authorization: Bearer $TOKEN_AQUECIMENTO" -H 'content-type: application/json' \
	--data "$(json nomeArquivo=aquecimento.mp4 tamanhoBytes="$(wc -c <"$arquivo_aq" | tr -d ' ')" contentType=video/mp4)")"
[ "$s" = "201" ] || erro "registro do vídeo de aquecimento: status $s"
id_aq="$(campo j.videoId <"$TMP/corpo")"
url_s3="$(campo j.upload.url <"$TMP/corpo")"
campos=()
while IFS= read -r linha; do
	[ -n "$linha" ] && campos+=(--form-string "$linha")
done < <(campo 'Object.entries(j.upload.campos).map(([k,v])=>k+"="+v).join("\n")' <"$TMP/corpo")
s="$(curl -s -o "$TMP/s3" -w '%{http_code}' "${campos[@]}" -F "file=@$arquivo_aq" "$url_s3")"
[ "$s" = "204" ] || erro "envio do aquecimento ao S3: status $s"
limite=$((SECONDS + ESPERA_AQUECIMENTO_S))
status=""
while [ "$SECONDS" -lt "$limite" ]; do
	req GET "/api/videos/$id_aq" -H "Authorization: Bearer $TOKEN_AQUECIMENTO" >/dev/null
	status="$(campo j.status <"$TMP/corpo")"
	case "$status" in
	CONCLUIDO) break ;;
	FALHOU | EXPIRADO) erro "o aquecimento terminou $status; confira os logs do processor antes de gravar" ;;
	esac
	sleep "$INTERVALO_S"
done
[ "$status" = "CONCLUIDO" ] || erro "o aquecimento não terminou em ${ESPERA_AQUECIMENTO_S}s (último status: ${status:-?})"
echo "ok: aquecimento CONCLUIDO"
s="$(req DELETE /api/auth/me -H "Authorization: Bearer $TOKEN_AQUECIMENTO")"
[ "$s" = "204" ] && TOKEN_AQUECIMENTO="" && echo "ok: usuário de aquecimento apagado"

etapa "5. port-forwards"
if [ -s "$ARQUIVO_PIDS" ]; then
	while read -r p; do kill "$p" 2>/dev/null || true; done <"$ARQUIVO_PIDS"
	sleep 1
fi
: >"$ARQUIVO_PIDS"
abrir() {
	nohup "$KUBECTL" port-forward "$1" "$2" -n "$3" >/dev/null 2>&1 &
	echo $! >>"$ARQUIVO_PIDS"
}
abrir svc/kube-prometheus-stack-grafana 3005:80 monitoramento
abrir svc/hck-fiapx-mailpit 8025:8025 "$AMBIENTE"
sleep 2
while read -r p; do
	kill -0 "$p" 2>/dev/null || erro "um port-forward caiu logo ao abrir (porta 3005 ou 8025 já em uso?)"
done <"$ARQUIVO_PIDS"
echo "ok: port-forwards no ar (PIDs em $ARQUIVO_PIDS)"

cat <<EOF

Pronto para gravar ($AMBIENTE), em $((SECONDS - INICIO)) s:
  Web:      $BASE_URL
  Usuário:  $EMAIL_DEMO (senha: cat $ARQUIVO_SENHA)
  Arquivos: $PASTA_ARQUIVOS
  Grafana:  http://localhost:3005  (dashboard "Processamento de vídeos", namespace $AMBIENTE)
            senha: aws ssm get-parameter --name /fiapx/grafana-admin-password --with-decryption --query Parameter.Value --output text
  Mailpit:  http://localhost:8025

Carga (colar num terminal à parte):
  cd $RAIZ/scripts/carga && k6 run -e GATEWAY_URL=$BASE_URL -e QUANTIDADE=$QUANTIDADE_K6 carga.js

Fechar os port-forwards no fim:
  kill \$(cat $ARQUIVO_PIDS)
EOF
