#!/usr/bin/env bash
# Confere os links dos documentos de entrega: cada URL http(s) precisa responder 200, seguindo redirecionamentos.
#
# Uso: scripts/demo/conferir-links.sh [--local <pasta-dos-clones>] [--com-prod] [--final] [arquivo.md ...]
#   sem arquivos: docs/entrega/checklist-requisitos.md e docs/entrega/entrega-hackathon.md
#   --local      links github.com/<org>/<repo>/(blob|tree)/main/<caminho> conferidos contra <pasta>/<repo>/<caminho>
#                (antes da promoção para a main, quando esses links ainda dão 404 no GitHub)
#   --com-prod   confere também as URLs do ambiente na AWS (execute-api), que só respondem com o ambiente no ar
#   --final      marcador "PREENCHER:" que sobrou é erro (use antes de gerar o PDF)
# Sai com 0 se tudo responde, 1 se algum link falhou (ou sobrou PREENCHER com --final), 2 em erro de uso.
set -uo pipefail

RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
ORG_URL="https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK"
LOCAL=""
COM_PROD=0
FINAL=0
arquivos=()
while [ $# -gt 0 ]; do
	case "$1" in
	--local)
		LOCAL="${2:-}"
		[ -d "$LOCAL" ] || { echo "--local precisa de uma pasta com os clones" >&2; exit 2; }
		shift 2
		;;
	--com-prod) COM_PROD=1; shift ;;
	--final) FINAL=1; shift ;;
	-*) echo "opção desconhecida: $1" >&2; exit 2 ;;
	*) arquivos+=("$1"); shift ;;
	esac
done
[ ${#arquivos[@]} -gt 0 ] || arquivos=("$RAIZ/docs/entrega/checklist-requisitos.md" "$RAIZ/docs/entrega/entrega-hackathon.md")
for a in "${arquivos[@]}"; do
	[ -f "$a" ] || { echo "arquivo não encontrado: $a" >&2; exit 2; }
done

falhas=0
vistos=" "

# status_http <url> → código final (HEAD; se o servidor recusar o HEAD, GET)
status_http() {
	local s
	s="$(curl -sIL -o /dev/null -w '%{http_code}' --max-time 20 "$1")"
	[ "$s" = "200" ] || s="$(curl -sL -o /dev/null -w '%{http_code}' --max-time 20 "$1")"
	printf '%s' "$s"
}

conferir() {
	local url="$1" origem="$2" caminho repo resto
	if [ -n "$LOCAL" ] && [[ "$url" == "$ORG_URL"* ]]; then
		resto="${url#"$ORG_URL"}"
		resto="${resto#/}"
		repo="${resto%%/*}"
		caminho=""
		if [[ "$resto" =~ ^[^/]+/(blob|tree)/main/(.+)$ ]]; then caminho="${BASH_REMATCH[2]}"; fi
		if [ -z "$resto" ] || [ -e "$LOCAL/$repo/$caminho" ]; then
			echo "ok local $url"
		else
			falhas=$((falhas + 1))
			echo "FAIL local $url ($origem; não existe $LOCAL/$repo/$caminho)"
		fi
		return
	fi
	if [ "$COM_PROD" = "0" ] && [[ "$url" == *".execute-api."* ]]; then
		echo "pulado (prod) $url"
		return
	fi
	local s
	s="$(status_http "$url")"
	if [ "$s" = "200" ]; then
		echo "ok $s $url"
	else
		falhas=$((falhas + 1))
		echo "FAIL $s $url ($origem)"
	fi
}

preencher=0
for a in "${arquivos[@]}"; do
	n="$(grep -c 'PREENCHER:' "$a")"
	preencher=$((preencher + n))
	# links markdown [texto](url) e autolinks <url>; âncora fora
	while IFS= read -r url; do
		url="${url%%#*}"
		[ -n "$url" ] || continue
		case "$vistos" in *" $url "*) continue ;; esac
		vistos="$vistos$url "
		conferir "$url" "$(basename "$a")"
	done < <(grep -oE '\]\(https?://[^) ]+\)|<https?://[^> ]+>' "$a" | sed -E 's/^\]\(//; s/\)$//; s/^<//; s/>$//')
done

echo
if [ "$preencher" -gt 0 ]; then
	echo "$preencher marcador PREENCHER restante(s)"
	[ "$FINAL" = "0" ] || falhas=$((falhas + 1))
fi
if [ "$falhas" -eq 0 ]; then
	echo "links ok"
	exit 0
fi
echo "$falhas problema(s)"
exit 1
