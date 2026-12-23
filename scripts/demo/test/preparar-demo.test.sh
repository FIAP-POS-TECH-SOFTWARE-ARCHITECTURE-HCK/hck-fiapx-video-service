#!/usr/bin/env bash
# Teste do preparar-demo.sh sem cluster: kubectl e smoke falsos, gateway pelo mock do teste de carga.
# Uso: bash scripts/demo/test/preparar-demo.test.sh   (precisa de node e ffmpeg)
# O padrão "condição && ok || falha" é seguro aqui: ok só imprime e sempre retorna 0.
# shellcheck disable=SC2015
set -uo pipefail

AQUI="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$AQUI/../preparar-demo.sh"
MOCK="$AQUI/../../carga/mock/gateway-mock.js"
TMP="$(mktemp -d)"
PORTA=$((20000 + RANDOM % 20000))
falhas=0
MOCK_PID=""

ok() { printf 'ok   - %s\n' "$1"; }
falha() {
	falhas=$((falhas + 1))
	printf 'FAIL - %s\n' "$1"
	[ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/       /'
}

parar_mock() { [ -z "$MOCK_PID" ] || kill "$MOCK_PID" 2>/dev/null; MOCK_PID=""; }
subir_mock() {
	parar_mock
	PORT="$PORTA" node "$MOCK" >"$TMP/mock.log" 2>&1 &
	MOCK_PID=$!
	for _ in $(seq 1 50); do curl -s "http://localhost:$PORTA/__estado" >/dev/null && return 0; sleep 0.1; done
	echo "mock não subiu" >&2
	exit 1
}
# matar_pids <arquivo>: encerra os PIDs listados, um por linha
matar_pids() {
	[ -f "$1" ] || return 0
	while read -r p; do kill "$p" 2>/dev/null; done <"$1"
}
# shellcheck disable=SC2329 # chamada pelo trap
limpar() {
	parar_mock
	matar_pids "$TMP/caso/.port-forwards.pid"
	rm -rf "$TMP"
}
trap limpar EXIT

# kubectl falso: registra as chamadas; "get nodes" imprime $FAKE_NODES; port-forward fica vivo.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/kubectl" <<'EOF'
#!/usr/bin/env bash
echo "kubectl $*" >>"$FAKE_LOG"
case "$1 $2" in
"get nodes") printf '%b' "$FAKE_NODES" ;;
"port-forward "*) exec sleep 60 ;;
esac
EOF
cat >"$TMP/bin/smoke.sh" <<'EOF'
#!/usr/bin/env bash
echo "smoke $*" >>"$FAKE_LOG"
exit "${FAKE_SMOKE_EXIT:-0}"
EOF
chmod +x "$TMP/bin/kubectl" "$TMP/bin/smoke.sh"

NODES_OK='ip-10-0-1-10 aws:///us-east-1a/i-0aaa1111 True\nip-10-0-2-20 aws:///us-east-1b/i-0bbb2222 True\n'

# rodar <ambiente> → saída em $TMP/saida, código em $codigo
rodar() {
	mkdir -p "$TMP/caso"
	: >"$TMP/caso/chamadas.log"
	FAKE_LOG="$TMP/caso/chamadas.log" \
		BASE_URL="http://localhost:$PORTA" KUBECTL="$TMP/bin/kubectl" SMOKE="$TMP/bin/smoke.sh" \
		PASTA_ARQUIVOS="$TMP/caso/arquivos" PASTA_CARGA="$TMP/caso/carga" ARQUIVO_SENHA="$TMP/caso/.senha-demo" \
		ARQUIVO_PIDS="$TMP/caso/.port-forwards.pid" QUANTIDADE_CARGA=2 INTERVALO_S=1 ESPERA_AQUECIMENTO_S=30 \
		bash "$SCRIPT" "$@" >"$TMP/saida" 2>&1
	codigo=$?
}
estado() { curl -s "http://localhost:$PORTA/__estado"; }

echo "# 1. caminho feliz em prod"
subir_mock
export FAKE_NODES="$NODES_OK" FAKE_SMOKE_EXIT=0
rodar prod
if [ "$codigo" = "0" ]; then ok "sai com 0"; else falha "sai com 0" "código $codigo; $(tail -20 "$TMP/saida")"; fi
grep -q "smoke prod" "$TMP/caso/chamadas.log" && ok "roda o smoke de prod" || falha "roda o smoke de prod"
for f in video-01.mp4 video-02.mp4 video-03.mp4 video-2min.mp4 documento.mp4; do
	[ -s "$TMP/caso/arquivos/$f" ] && ok "gera $f" || falha "gera $f"
done
dur="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP/caso/arquivos/video-2min.mp4" 2>/dev/null | cut -d. -f1)"
[ "$dur" = "120" ] && ok "video-2min.mp4 tem 120 s" || falha "video-2min.mp4 tem 120 s" "duração: ${dur:-?}"
dur="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP/caso/arquivos/video-01.mp4" 2>/dev/null | cut -d. -f1)"
[ "$dur" = "30" ] && ok "video-01.mp4 tem 30 s" || falha "video-01.mp4 tem 30 s" "duração: ${dur:-?}"
if ffprobe -v error "$TMP/caso/arquivos/documento.mp4" >/dev/null 2>&1; then falha "documento.mp4 não é vídeo"; else ok "documento.mp4 não é vídeo"; fi
[ "$(find "$TMP/caso/carga" -maxdepth 1 -name 'video-*.mp4' | wc -l)" -ge 2 ] && ok "gera os vídeos da carga" || falha "gera os vídeos da carga"
[ -s "$TMP/caso/.senha-demo" ] && ok "guarda a senha do usuário de demo" || falha "guarda a senha do usuário de demo"
senha="$(cat "$TMP/caso/.senha-demo")"
s="$(curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' \
	--data "{\"email\":\"demo@fiapx.local\",\"senha\":\"$senha\"}" "http://localhost:$PORTA/api/auth/login")"
[ "$s" = "200" ] && ok "demo@fiapx.local entra com a senha guardada" || falha "demo@fiapx.local entra com a senha guardada" "status $s"
grep -q "aquecimento CONCLUIDO" "$TMP/saida" && ok "espera o aquecimento ficar CONCLUIDO" || falha "espera o aquecimento ficar CONCLUIDO"
e="$(estado)"
node -e 'const e=JSON.parse(process.argv[1]);process.exit(e.usuariosAtivos===1&&e.excluidos.length===1?0:1)' "$e" \
	&& ok "apaga o usuário do aquecimento e deixa só o de demo" || falha "apaga o usuário do aquecimento e deixa só o de demo" "$e"
grep -q "port-forward svc/kube-prometheus-stack-grafana 3005:80 -n monitoramento" "$TMP/caso/chamadas.log" \
	&& ok "port-forward do Grafana na 3005" || falha "port-forward do Grafana na 3005"
grep -q "port-forward svc/hck-fiapx-mailpit 8025:8025 -n prod" "$TMP/caso/chamadas.log" \
	&& ok "port-forward do Mailpit de prod na 8025" || falha "port-forward do Mailpit de prod na 8025"
vivos=0
while read -r p; do kill -0 "$p" 2>/dev/null && vivos=$((vivos + 1)); done <"$TMP/caso/.port-forwards.pid"
[ "$vivos" = "2" ] && ok "port-forwards seguem vivos depois do script" || falha "port-forwards seguem vivos depois do script" "vivos: $vivos"
grep -q "http://localhost:3005" "$TMP/saida" && grep -q "http://localhost:8025" "$TMP/saida" \
	&& ok "imprime as URLs do Grafana e do Mailpit" || falha "imprime as URLs do Grafana e do Mailpit"
grep -q "k6 run -e GATEWAY_URL=http://localhost:$PORTA -e QUANTIDADE=50 carga.js" "$TMP/saida" \
	&& ok "imprime o comando do k6 com 50 vídeos" || falha "imprime o comando do k6 com 50 vídeos" "$(grep k6 "$TMP/saida")"
if grep -qF "$senha" "$TMP/saida"; then falha "não mostra a senha na tela"; else ok "não mostra a senha na tela"; fi
pids_antigos="$(cat "$TMP/caso/.port-forwards.pid")"

echo
echo "# 2. segunda rodada: usuário de demo já existe, port-forwards antigos são trocados"
rodar prod
if [ "$codigo" = "0" ]; then ok "sai com 0"; else falha "sai com 0" "código $codigo; $(tail -20 "$TMP/saida")"; fi
[ "$(cat "$TMP/caso/.senha-demo")" = "$senha" ] && ok "mantém a senha" || falha "mantém a senha"
antigos_vivos=0
for p in $pids_antigos; do kill -0 "$p" 2>/dev/null && antigos_vivos=$((antigos_vivos + 1)); done
[ "$antigos_vivos" = "0" ] && ok "encerra os port-forwards da rodada anterior" || falha "encerra os port-forwards da rodada anterior"
matar_pids "$TMP/caso/.port-forwards.pid"

echo
echo "# 2b. arquivo de senha perdido com a conta já criada"
rm -f "$TMP/caso/.senha-demo"
rodar prod
[ "$codigo" != "0" ] && ok "sai com erro" || falha "sai com erro"
grep -q "EMAIL_DEMO=" "$TMP/saida" && ok "sugere outro e-mail com EMAIL_DEMO" || falha "sugere outro e-mail com EMAIL_DEMO" "$(tail -3 "$TMP/saida")"
rm -f "$TMP/caso/.senha-demo"
EMAIL_DEMO=demo2@fiapx.local rodar prod
[ "$codigo" = "0" ] && grep -q "demo2@fiapx.local" "$TMP/saida" \
	&& ok "EMAIL_DEMO troca o usuário de demo" || falha "EMAIL_DEMO troca o usuário de demo" "código $codigo; $(tail -3 "$TMP/saida")"
matar_pids "$TMP/caso/.port-forwards.pid"

echo
echo "# 3. homolog: carga de 20 e Mailpit de homolog"
EMAIL_DEMO=demo2@fiapx.local rodar homolog
grep -q "port-forward svc/hck-fiapx-mailpit 8025:8025 -n homolog" "$TMP/caso/chamadas.log" \
	&& ok "port-forward do Mailpit de homolog" || falha "port-forward do Mailpit de homolog"
grep -q "QUANTIDADE=20 carga.js" "$TMP/saida" && ok "k6 com 20 vídeos em homolog" || falha "k6 com 20 vídeos em homolog"
matar_pids "$TMP/caso/.port-forwards.pid"

echo
echo "# 4. node fora do ar"
subir_mock
rm -rf "$TMP/caso"
export FAKE_NODES='ip-10-0-1-10 aws:///us-east-1a/i-0aaa1111 True\nip-10-0-2-20 aws:///us-east-1b/i-0bbb2222 Unknown\n'
rodar prod
[ "$codigo" != "0" ] && ok "sai com erro" || falha "sai com erro"
grep -q "aws ec2 reboot-instances --instance-ids i-0bbb2222" "$TMP/saida" \
	&& ok "imprime o reboot só do node fora" || falha "imprime o reboot só do node fora" "$(cat "$TMP/saida")"
grep -q "smoke" "$TMP/caso/chamadas.log" && falha "não roda o smoke" || ok "não roda o smoke"

echo
echo "# 5. smoke falhou"
export FAKE_NODES="$NODES_OK" FAKE_SMOKE_EXIT=1
rodar prod
[ "$codigo" != "0" ] && ok "sai com erro" || falha "sai com erro"
[ "$(node -e 'console.log(JSON.parse(process.argv[1]).usuariosAtivos)' "$(estado)")" = "0" ] \
	&& ok "não cria usuário" || falha "não cria usuário"

echo
echo "# 6. aquecimento termina FALHOU"
parar_mock
PORT="$PORTA" MOCK_FALHAR=1 node "$MOCK" >"$TMP/mock.log" 2>&1 &
MOCK_PID=$!
sleep 1
rm -rf "$TMP/caso"
export FAKE_SMOKE_EXIT=0
rodar prod
[ "$codigo" != "0" ] && ok "sai com erro" || falha "sai com erro"
grep -q "aquecimento terminou FALHOU" "$TMP/saida" && ok "explica a falha" || falha "explica a falha" "$(tail -5 "$TMP/saida")"
[ ! -f "$TMP/caso/.port-forwards.pid" ] && ok "não abre port-forward" || falha "não abre port-forward"

echo
echo "# 7. ambiente inválido"
rodar local
[ "$codigo" = "2" ] && ok "sai com 2" || falha "sai com 2" "código $codigo"

echo
if [ "$falhas" -eq 0 ]; then echo "preparar-demo.test.sh ok"; exit 0; fi
echo "preparar-demo.test.sh: $falhas falha(s)"
exit 1
