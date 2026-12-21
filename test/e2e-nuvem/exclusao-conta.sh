#!/usr/bin/env bash
# Exclusão de conta ponta a ponta: com um vídeo pronto e outro ainda em processamento, a conta é
# excluída e nada do usuário pode sobrar (S3, banco do video, API).
#
# Uso: test/e2e-nuvem/exclusao-conta.sh <homolog|prod>
# ESPERA_SEGUNDOS (padrão 600) limita quanto tempo esperar a limpeza depois do DELETE.
set -uo pipefail
source "$(dirname "$0")/comum.sh"

echo "exclusão de conta ponta a ponta: $AMBIENTE ($BASE_URL)"

etapa "1. cadastro"
criar_usuario || exit 1

etapa "2. um vídeo curto pronto e um longo em processamento"
gerar_video "$TMP/curto.mp4" 3
gerar_video "$TMP/longo.mp4" 300
registrar "$TMP/curto.mp4" && CURTO="$VIDEO_ID" || exit 1
registrar "$TMP/longo.mp4" && LONGO="$VIDEO_ID" || exit 1
s="$(enviar "$CURTO" "$TMP/curto.mp4")"
[ "$s" = "204" ] && ok "envio do curto ao S3" || falha "envio do curto ao S3" "status $s"
if esperar_status "$CURTO" CONCLUIDO 300; then ok "curto CONCLUIDO"; else falha "curto CONCLUIDO"; fi
s="$(enviar "$LONGO" "$TMP/longo.mp4")"
[ "$s" = "204" ] && ok "envio do longo ao S3" || falha "envio do longo ao S3" "status $s"
if esperar_status "$LONGO" PROCESSANDO 180; then ok "longo PROCESSANDO"; else falha "longo PROCESSANDO"; fi

etapa "3. exclusão da conta com o longo ainda em processamento"
TOKEN_ANTIGO="$TOKEN"
s="$(autenticado DELETE /api/auth/me)"
[ "$s" = "204" ] && ok "DELETE /api/auth/me → 204" || falha "DELETE /api/auth/me → 204" "status $s"
TOKEN=""

etapa "4. nada do usuário pode sobrar"
objetos() { aws s3api list-objects-v2 --bucket "$BUCKET" --prefix "$1" --query 'KeyCount' --output text 2>/dev/null | tr -d '\r'; }
limite=$((SECONDS + ${ESPERA_SEGUNDOS:-600}))
sleep 120
# O zip do longo só é apagado quando o processor termina e o VideoProcessado encontra o vídeo apagado.
until [ "$(objetos "uploads/$USUARIO_ID/")" = "0" ] && [ "$(objetos "zips/$USUARIO_ID/")" = "0" ]; do
	[ "$SECONDS" -lt "$limite" ] || break
	sleep 15
done
u="$(objetos "uploads/$USUARIO_ID/")"
z="$(objetos "zips/$USUARIO_ID/")"
[ "$u" = "0" ] && ok "s3://$BUCKET/uploads/$USUARIO_ID/ vazio" || falha "s3://$BUCKET/uploads/$USUARIO_ID/ vazio" "$u objeto(s)"
[ "$z" = "0" ] && ok "s3://$BUCKET/zips/$USUARIO_ID/ vazio (inclusive o zip do longo)" || falha "s3://$BUCKET/zips/$USUARIO_ID/ vazio" "$z objeto(s)"

s="$(req GET /api/videos -H "Authorization: Bearer $TOKEN_ANTIGO")"
itens="$(campo 'j.itens ? j.itens.length : ""' <"$TMP/corpo")"
if [ "$s" = "401" ] || { [ "$s" = "200" ] && [ "$itens" = "0" ]; }; then
	ok "GET /api/videos com o token antigo → $s${itens:+ ($itens itens)}"
else
	falha "GET /api/videos com o token antigo → 401 ou lista vazia" "status $s, itens $itens"
fi

# Contagem direto no banco do video, por um pod temporário com psql (a URL vem do Secret do serviço).
DB_URL="$(kubectl get secret hck-fiapx-video-service-secrets -n "$NAMESPACE" -o jsonpath='{.data.DATABASE_URL}' | base64 -d)"
DB_URL="${DB_URL%%\?*}"
registros="$(kubectl run "psql-e2e-$RANDOM" -n "$NAMESPACE" --rm -i --restart=Never --quiet --image=postgres:18-alpine \
	--env "DB_URL=$DB_URL" -- sh -c "psql \"\$DB_URL\" -tAc 'SELECT count(*) FROM \"Video\" WHERE \"usuarioId\" = '\''$USUARIO_ID'\'''" 2>/dev/null | tr -d '\r[:space:]')"
[ "$registros" = "0" ] && ok "banco do video: 0 registros do usuário" || falha "banco do video: 0 registros do usuário" "resultado: ${registros:-sem resposta}"
