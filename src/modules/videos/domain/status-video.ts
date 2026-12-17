/** Ciclo de vida do vídeo (contrato §5). Os valores são os mesmos gravados no banco e devolvidos pela API. */
export enum StatusVideo {
	AGUARDANDO_UPLOAD = "AGUARDANDO_UPLOAD",
	NA_FILA = "NA_FILA",
	PROCESSANDO = "PROCESSANDO",
	CONCLUIDO = "CONCLUIDO",
	FALHOU = "FALHOU",
	EXPIRADO = "EXPIRADO",
}

export type CodigoFalha = "FORMATO_INVALIDO" | "SEM_FRAMES" | "ERRO_FFMPEG" | "VIDEO_MUITO_LONGO" | "ESGOTOU_TENTATIVAS";

/** Fatos que mudam o status do vídeo: upload no S3, eventos do processador e expiração do prazo de upload. */
export type EventoVideo =
	| { tipo: "UploadRecebido" }
	| { tipo: "ProcessamentoIniciado"; tentativa: number }
	| { tipo: "VideoProcessado"; chaveZip: string; tamanhoZipBytes: number; quantidadeFrames: number; duracaoProcessamentoMs: number }
	| { tipo: "VideoFalhou"; codigo: CodigoFalha; motivo: string }
	| { tipo: "Expirou" };

export type TipoEventoVideo = EventoVideo["tipo"];
