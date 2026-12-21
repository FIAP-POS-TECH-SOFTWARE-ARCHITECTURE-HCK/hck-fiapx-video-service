#!/usr/bin/env bash
# Expirações: a URL de download vale 5 min, o POST pré-assinado de upload vale 15 min e um vídeo
# registrado sem upload vira EXPIRADO depois do prazo (PRAZO_UPLOAD_MINUTOS do video-service).
#
# Uso: test/e2e-nuvem/expiracoes.sh <homolog|prod>
# Leva cerca de 17 min. A parte do EXPIRADO só roda quando o prazo do ambiente cabe em
# MAX_PRAZO_MINUTOS (padrão 30); defina um valor maior para esperar mesmo assim.
set -uo pipefail
source "$(dirname "$0")/comum.sh"

echo "expirações: $AMBIENTE ($BASE_URL)"
criar_usuario || exit 1

etapa "1. preparação"
gerar_video "$TMP/curto.mp4" 3
registrar "$TMP/curto.mp4" && PRONTO="$VIDEO_ID" || exit 1
s="$(enviar "$PRONTO" "$TMP/curto.mp4")"
[ "$s" = "204" ] && ok "envio ao S3" || falha "envio ao S3" "status $s"
esperar_status "$PRONTO" CONCLUIDO 300 && ok "vídeo CONCLUIDO" || falha "vídeo CONCLUIDO"
# Registrado e nunca enviado dentro do prazo: serve para o POST expirado e para o EXPIRADO.
registrar "$TMP/curto.mp4" && PENDENTE="$VIDEO_ID" || exit 1
INICIO_PENDENTE=$SECONDS
ok "vídeo $PENDENTE registrado sem upload"

s="$(autenticado GET "/api/videos/$PRONTO/download")"
URL_DOWNLOAD="$(campo j.url <"$TMP/corpo")"
INICIO_DOWNLOAD=$SECONDS
[ "$s" = "200" ] && [ -n "$URL_DOWNLOAD" ] || falha "URL de download" "status $s"
s="$(curl -s -o /dev/null -w '%{http_code}' "$URL_DOWNLOAD")"
[ "$s" = "200" ] && ok "download na hora → 200" || falha "download na hora → 200" "status $s"

esperar_ate() { local alvo=$(($1 + $2)); [ "$SECONDS" -ge "$alvo" ] || sleep $((alvo - SECONDS)); }

etapa "2. URL de download aos 6 min"
esperar_ate "$INICIO_DOWNLOAD" 360
s="$(curl -s -o "$TMP/s3" -w '%{http_code}' "$URL_DOWNLOAD")"
if [ "$s" = "403" ] && grep -q "Request has expired" "$TMP/s3"; then ok "download aos 6 min → 403 Request has expired"; else falha "download aos 6 min → 403 Request has expired" "status $s: $(head -c 200 "$TMP/s3")"; fi

etapa "3. POST pré-assinado aos 16 min"
esperar_ate "$INICIO_PENDENTE" 960
s="$(enviar "$PENDENTE" "$TMP/curto.mp4")"
[ "$s" = "403" ] && ok "upload aos 16 min → 403" || falha "upload aos 16 min → 403" "status $s: $(head -c 200 "$TMP/s3")"

etapa "4. vídeo sem upload vira EXPIRADO"
PRAZO="$(kubectl get configmap hck-fiapx-video-service-config -n "$NAMESPACE" -o jsonpath='{.data.PRAZO_UPLOAD_MINUTOS}' 2>/dev/null)"
PRAZO="${PRAZO:-60}"
if [ "$PRAZO" -gt "${MAX_PRAZO_MINUTOS:-30}" ]; then
	echo "       pulado: prazo de $PRAZO min em $AMBIENTE (MAX_PRAZO_MINUTOS=${MAX_PRAZO_MINUTOS:-30})"
else
	# A expiração roda a cada 5 min: prazo + 6 min de folga.
	restante=$((PRAZO * 60 + 360 - (SECONDS - INICIO_PENDENTE)))
	[ "$restante" -gt 0 ] || restante=60
	if esperar_status "$PENDENTE" EXPIRADO "$restante"; then ok "EXPIRADO depois de $PRAZO min"; else falha "EXPIRADO depois de $PRAZO min"; fi
fi
