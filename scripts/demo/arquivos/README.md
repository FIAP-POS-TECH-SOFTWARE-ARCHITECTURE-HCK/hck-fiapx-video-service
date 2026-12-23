# Arquivos da demo

Pasta preenchida pelo `../preparar-demo.sh` (o conteúdo não é versionado):

| Arquivo                         | O que é                                                         | Para que serve na gravação                                                |
| ------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `video-01.mp4` a `video-03.mp4` | 30 s cada, ~1 MB (gerados pelo `scripts/carga/gerar-videos.sh`) | envio de 3 vídeos de uma vez, com o progresso de cada um                  |
| `video-2min.mp4`                | 2 min, ~4 MB                                                    | um processamento mais longo, para o status ficar visível em "Processando" |
| `documento.mp4`                 | texto com extensão `.mp4`                                       | o processamento termina em "Falhou" e chega o e-mail no Mailpit           |

Para gerar de novo, rode `scripts/demo/preparar-demo.sh <homolog|prod>` ou só os vídeos:

```bash
scripts/carga/gerar-videos.sh 3 30 scripts/demo/arquivos
```
