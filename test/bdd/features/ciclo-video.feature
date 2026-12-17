# language: pt
Funcionalidade: Ciclo de vida do vídeo
  Como pessoa que envia vídeos ao FIAP X
  Quero acompanhar cada vídeo do envio até o zip
  Para baixar os frames quando o processamento termina ou saber por que falhou

  Cenário: Vídeo processado com sucesso
    Dado que estou autenticada como Maria
    Quando registro o vídeo "aula.mp4" e envio o arquivo ao S3 com o formulário recebido
    Então o vídeo fica "NA_FILA"
    Quando o processador começa a processar o vídeo
    Então o vídeo fica "PROCESSANDO"
    Quando o processador grava o zip com 12 frames
    Então o vídeo fica "CONCLUIDO"
    E consigo baixar o zip do vídeo

  Cenário: Vídeo inválido
    Dado que estou autenticada como Maria
    Quando registro o vídeo "nao-e-video.mp4" e envio o arquivo ao S3 com o formulário recebido
    E o processador informa que o arquivo não contém vídeo
    Então o vídeo fica "FALHOU" com o código "FORMATO_INVALIDO"

  Cenário: Processador esgota as tentativas
    Dado que estou autenticada como Maria
    Quando registro o vídeo "pesado.mp4" e envio o arquivo ao S3 com o formulário recebido
    E a mensagem do vídeo vai para a DLQ do processamento
    Então o vídeo fica "FALHOU" com o código "ESGOTOU_TENTATIVAS"
    E a notificação recebe o VideoFalhou com o meu e-mail
