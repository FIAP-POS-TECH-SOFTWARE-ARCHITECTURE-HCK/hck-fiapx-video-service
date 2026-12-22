# Funções comuns dos testes ponta a ponta contra um ambiente na AWS (homolog ou prod), pelo gateway.
# Uso: source "$(dirname "$0")/comum.sh" <homolog|prod>
# BASE_URL, BUCKET e NAMESPACE no ambiente substituem o SSM e o padrão.
# Precisa de curl, node, ffmpeg, aws e kubectl (este com acesso ao cluster).

AMBIENTE="${1:-}"
if [ "$AMBIENTE" != "homolog" ] && [ "$AMBIENTE" != "prod" ]; then
	echo "uso: $(basename "$0") <homolog|prod>" >&2
	exit 2
fi

ssm() {
	aws ssm get-parameter --region "${AWS_REGION:-us-east-1}" --name "$1" --with-decryption --query Parameter.Value --output text | tr -d '\r'
}
BASE_URL="${BASE_URL:-$(ssm "/fiapx/$AMBIENTE/web-url")}"
BUCKET="${BUCKET:-$(ssm "/fiapx/$AMBIENTE/s3-bucket-videos")}"
NAMESPACE="${NAMESPACE:-$AMBIENTE}"
if [ -z "$BASE_URL" ] || [ -z "$BUCKET" ]; then
	echo "sem web-url ou s3-bucket-videos de $AMBIENTE no SSM" >&2
	exit 2
fi

TMP="$(mktemp -d)"
falhas=0
TOKEN=""

ok() { printf 'ok   - %s\n' "$1"; }
falha() {
	falhas=$((falhas + 1))
	printf 'FAIL - %s\n' "$1"
	[ -z "${2:-}" ] || printf '       %s\n' "$2"
}
etapa() { printf '\n# %s\n' "$1"; }

# req <método> <caminho> [curl args...] → status; corpo em $TMP/corpo
req() {
	local metodo="$1" caminho="$2"
	shift 2
	curl -s -o "$TMP/corpo" -w '%{http_code}' -X "$metodo" "$@" "$BASE_URL$caminho"
}
autenticado() {
	local metodo="$1" caminho="$2"
	shift 2
	req "$metodo" "$caminho" -H "Authorization: Bearer $TOKEN" "$@"
}

# campo <expressão js sobre j> < corpo
campo() {
	node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{try{const j=JSON.parse(t);const v=('"$1"');console.log(v===undefined||v===null?"":typeof v==="string"?v:JSON.stringify(v))}catch{console.log("")}})'
}
# json chave=valor ... → objeto JSON (montado pelo node, por causa de acentos e aspas)
json() {
	node -e 'const o={};for(const a of process.argv.slice(1)){const i=a.indexOf("=");const v=a.slice(i+1);o[a.slice(0,i)]=/^\d+$/.test(v)?Number(v):v}console.log(JSON.stringify(o))' "$@"
}

# Cria um usuário descartável e deixa TOKEN e USUARIO_ID preenchidos.
criar_usuario() {
	EMAIL="e2e+$(date +%s)$RANDOM@fiapx.local"
	SENHA="E2e-$RANDOM-$RANDOM"
	local status
	status="$(req POST /api/auth/cadastro -H 'content-type: application/json' --data "$(json nome="Teste ponta a ponta" email="$EMAIL" senha="$SENHA")")"
	[ "$status" = "201" ] || { falha "cadastro" "status $status: $(cat "$TMP/corpo")"; return 1; }
	status="$(req POST /api/auth/login -H 'content-type: application/json' --data "$(json email="$EMAIL" senha="$SENHA")")"
	TOKEN="$(campo j.accessToken <"$TMP/corpo")"
	[ "$status" = "200" ] && [ -n "$TOKEN" ] || { falha "login" "status $status"; return 1; }
	autenticado GET /api/auth/me >/dev/null
	USUARIO_ID="$(campo j.id <"$TMP/corpo")"
	ok "usuário $EMAIL ($USUARIO_ID)"
}

# Apaga o usuário de teste (e, pelo UsuarioExcluido, os vídeos dele). Ignora se já foi apagado.
apagar_usuario() {
	[ -n "$TOKEN" ] || return 0
	curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/auth/me" || true
}

# gerar_video <arquivo> <segundos>: vídeo pequeno (320x240, 10 fps) gerado pelo ffmpeg.
gerar_video() {
	ffmpeg -loglevel error -y -f lavfi -i "testsrc=size=320x240:rate=10:duration=$2" -pix_fmt yuv420p "$1"
}

# registrar <arquivo> → VIDEO_ID; o POST pré-assinado fica em $TMP/upload-<id>.json
registrar() {
	local arquivo="$1" tamanho status
	tamanho="$(wc -c <"$arquivo" | tr -d ' ')"
	status="$(autenticado POST /api/videos -H 'content-type: application/json' \
		--data "$(json nomeArquivo="$(basename "$arquivo")" tamanhoBytes="$tamanho" contentType=video/mp4)")"
	VIDEO_ID="$(campo j.videoId <"$TMP/corpo")"
	[ "$status" = "201" ] && [ -n "$VIDEO_ID" ] || { falha "registro de $(basename "$arquivo")" "status $status: $(cat "$TMP/corpo")"; return 1; }
	cp "$TMP/corpo" "$TMP/upload-$VIDEO_ID.json"
}

# enviar <video_id> <arquivo> → status do POST ao S3 (campos do pré-assinado e o arquivo por último)
enviar() {
	local id="$1" arquivo="$2" url
	local -a campos=()
	url="$(campo j.upload.url <"$TMP/upload-$id.json")"
	while IFS= read -r linha; do
		campos+=(--form-string "$linha")
	done < <(campo 'Object.entries(j.upload.campos).map(([k,v])=>k+"="+v).join("\n")' <"$TMP/upload-$id.json")
	curl -s -o "$TMP/s3" -w '%{http_code}' "${campos[@]}" -F "file=@$arquivo" "$url"
}

# status_video <id> → status atual
status_video() {
	autenticado GET "/api/videos/$1" >/dev/null
	campo j.status <"$TMP/corpo"
}

# esperar_status <id> <status> <limite em segundos> → 0 quando chega
esperar_status() {
	local id="$1" alvo="$2" limite=$((SECONDS + $3)) atual=""
	while [ "$SECONDS" -lt "$limite" ]; do
		atual="$(status_video "$id")"
		[ "$atual" = "$alvo" ] && return 0
		sleep 5
	done
	echo "       último status de $id: ${atual:-?}"
	return 1
}

encerrar() {
	trap - EXIT
	apagar_usuario
	rm -rf "$TMP"
	echo
	if [ "$falhas" -eq 0 ]; then
		echo "$(basename "$0") $AMBIENTE ok"
		exit 0
	fi
	echo "$(basename "$0") $AMBIENTE: $falhas falha(s)"
	exit 1
}
trap encerrar EXIT
