#!/usr/bin/env bash
# Gera os vídeos sintéticos do teste de carga (ffmpeg testsrc, ~1 MB cada).
# Uso: ./gerar-videos.sh [quantidade=20] [duracao_segundos=30] [pasta=./videos]
set -euo pipefail

QUANTIDADE="${1:-20}"
DURACAO="${2:-30}"
PASTA="${3:-$(dirname "$0")/videos}"

if ! [[ "$QUANTIDADE" =~ ^[1-9][0-9]*$ && "$DURACAO" =~ ^[1-9][0-9]*$ ]]; then
  echo "Uso: $0 [quantidade] [duracao_segundos] [pasta]" >&2
  exit 2
fi
command -v ffmpeg >/dev/null || { echo "ffmpeg não encontrado no PATH" >&2; exit 1; }

mkdir -p "$PASTA"
for i in $(seq 1 "$QUANTIDADE"); do
  n=$(printf '%02d' "$i")
  # bitrate fixo de ~270 kbit/s => ~1 MB em 30 s; a semente do testsrc muda a cor do vídeo por arquivo.
  ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i "testsrc2=size=640x360:rate=24:duration=${DURACAO}" \
    -vf "hue=h=$((i * 17 % 360))" \
    -c:v libx264 -preset veryfast -b:v 270k -maxrate 270k -bufsize 540k -pix_fmt yuv420p -an \
    "$PASTA/video-$n.mp4"
  echo "gerado $PASTA/video-$n.mp4 ($(wc -c <"$PASTA/video-$n.mp4") bytes)"
done
