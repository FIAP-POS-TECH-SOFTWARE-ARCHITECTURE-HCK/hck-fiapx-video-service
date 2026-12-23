#!/usr/bin/env bash
# Teste do conferir-links.sh com um servidor HTTP local e uma pasta de clones falsa.
# Uso: bash scripts/demo/test/conferir-links.test.sh   (precisa de node)
# O padrão "condição && ok || falha" é seguro aqui: ok só imprime e sempre retorna 0.
# shellcheck disable=SC2015
set -uo pipefail

AQUI="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$AQUI/../conferir-links.sh"
TMP="$(mktemp -d)"
PORTA=$((20000 + RANDOM % 20000))
falhas=0
SRV_PID=""

ok() { printf 'ok   - %s\n' "$1"; }
falha() {
	falhas=$((falhas + 1))
	printf 'FAIL - %s\n' "$1"
	[ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/       /'
}
trap '[ -z "$SRV_PID" ] || kill "$SRV_PID" 2>/dev/null; rm -rf "$TMP"' EXIT

# Servidor: 200 em /ok*, redireciona /mudou → /ok, HEAD 405 e GET 200 em /sem-head, 404 no resto.
cat >"$TMP/srv.js" <<'EOF'
require("node:http").createServer((req, res) => {
  const p = req.url.split("?")[0];
  if (p.startsWith("/ok")) { res.writeHead(200); return res.end("ok"); }
  if (p === "/mudou") { res.writeHead(301, { Location: "/ok-destino" }); return res.end(); }
  if (p === "/sem-head") { res.writeHead(req.method === "HEAD" ? 405 : 200); return res.end(); }
  res.writeHead(404); res.end();
}).listen(Number(process.argv[2]));
EOF
node "$TMP/srv.js" "$PORTA" &
SRV_PID=$!
for _ in $(seq 1 50); do curl -s "http://localhost:$PORTA/ok" >/dev/null && break; sleep 0.1; done
U="http://localhost:$PORTA"

rodar() {
	bash "$SCRIPT" "$@" >"$TMP/saida" 2>&1
	codigo=$?
}

echo "# 1. todos os links respondem"
cat >"$TMP/bom.md" <<EOF
Texto com [um link]($U/ok), [outro com âncora]($U/ok-2#secao), [redirecionado]($U/mudou),
[sem HEAD]($U/sem-head), <$U/ok-3> e o mesmo [link de novo]($U/ok).
[relativo](../arquitetura/visao-geral.md) e [e-mail](mailto:alguem@exemplo.com) não são conferidos.
EOF
rodar "$TMP/bom.md"
[ "$codigo" = "0" ] && ok "sai com 0" || falha "sai com 0" "código $codigo; $(cat "$TMP/saida")"
[ "$(grep -c '^ok ' "$TMP/saida")" = "5" ] && ok "confere 5 links distintos" || falha "confere 5 links distintos" "$(cat "$TMP/saida")"
grep -q "mailto" "$TMP/saida" && falha "ignora mailto" || ok "ignora mailto"

echo
echo "# 2. link quebrado"
printf 'Um [quebrado](%s/nao-existe) e um [bom](%s/ok).\n' "$U" "$U" >"$TMP/ruim.md"
rodar "$TMP/ruim.md"
[ "$codigo" = "1" ] && ok "sai com 1" || falha "sai com 1" "código $codigo"
grep -q "^FAIL 404 $U/nao-existe" "$TMP/saida" && ok "mostra o status e o link quebrado" || falha "mostra o status e o link quebrado" "$(cat "$TMP/saida")"
grep -q "ruim.md" "$TMP/saida" && ok "mostra em que arquivo está" || falha "mostra em que arquivo está"

echo
echo "# 3. links de prod só com --com-prod"
printf '[web de prod](https://abc123.execute-api.us-east-1.amazonaws.com/videos) e [bom](%s/ok)\n' "$U" >"$TMP/prod.md"
rodar "$TMP/prod.md"
[ "$codigo" = "0" ] && ok "sem --com-prod: sai com 0" || falha "sem --com-prod: sai com 0" "$(cat "$TMP/saida")"
grep -q "^pulado .*execute-api" "$TMP/saida" && ok "sem --com-prod: avisa que pulou" || falha "sem --com-prod: avisa que pulou"

echo
echo "# 4. --local confere os links do GitHub contra os clones"
ORG="https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK"
mkdir -p "$TMP/clones/hck-fiapx-video-service/docs/arquitetura/adr" "$TMP/clones/hck-fiapx-web"
touch "$TMP/clones/hck-fiapx-video-service/docs/arquitetura/visao-geral.md"
cat >"$TMP/github.md" <<EOF
[org]($ORG), [repo]($ORG/hck-fiapx-web), [arquivo]($ORG/hck-fiapx-video-service/blob/main/docs/arquitetura/visao-geral.md#3-containers),
[pasta]($ORG/hck-fiapx-video-service/tree/main/docs/arquitetura/adr), [externo]($U/ok)
EOF
rodar --local "$TMP/clones" "$TMP/github.md"
[ "$codigo" = "0" ] && ok "sai com 0" || falha "sai com 0" "$(cat "$TMP/saida")"
grep -q "^ok local .*visao-geral.md" "$TMP/saida" && ok "arquivo conferido no clone" || falha "arquivo conferido no clone" "$(cat "$TMP/saida")"
grep -q "^ok 200 $U/ok" "$TMP/saida" && ok "link de fora do GitHub continua por HTTP" || falha "link de fora do GitHub continua por HTTP"
printf '[sumiu](%s/hck-fiapx-video-service/blob/main/docs/nao-existe.md)\n' "$ORG" >"$TMP/github-ruim.md"
rodar --local "$TMP/clones" "$TMP/github-ruim.md"
[ "$codigo" = "1" ] && grep -q "^FAIL local .*nao-existe.md" "$TMP/saida" \
	&& ok "arquivo que não existe no clone falha" || falha "arquivo que não existe no clone falha" "$(cat "$TMP/saida")"

echo
echo "# 5. PREENCHER"
printf 'PREENCHER: link do vídeo\n[bom](%s/ok)\n' "$U" >"$TMP/preencher.md"
rodar "$TMP/preencher.md"
[ "$codigo" = "0" ] && grep -q "1 marcador PREENCHER" "$TMP/saida" \
	&& ok "sem --final: só avisa" || falha "sem --final: só avisa" "$(cat "$TMP/saida")"
rodar --final "$TMP/preencher.md"
[ "$codigo" = "1" ] && ok "com --final: falha" || falha "com --final: falha" "código $codigo"

echo
echo "# 6. arquivo inexistente"
rodar "$TMP/nao-existe.md"
[ "$codigo" = "2" ] && ok "sai com 2" || falha "sai com 2" "código $codigo"

echo
if [ "$falhas" -eq 0 ]; then echo "conferir-links.test.sh ok"; exit 0; fi
echo "conferir-links.test.sh: $falhas falha(s)"
exit 1
