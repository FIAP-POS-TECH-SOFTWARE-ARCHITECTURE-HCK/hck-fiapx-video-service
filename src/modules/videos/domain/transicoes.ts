import { StatusVideo, type TipoEventoVideo } from "./status-video";

/**
 * Resultado de um evento num status:
 * - um `StatusVideo`: muda para ele;
 * - `PERMANECE`: o evento não se aplica a esse status e nada muda;
 * - `IGNORA`: estado final, o evento é descartado sem efeito;
 * - `CONTA_TENTATIVA`: continua no mesmo status e soma uma tentativa (reentrega ao processador).
 */
export type Destino = StatusVideo | "PERMANECE" | "IGNORA" | "CONTA_TENTATIVA";

const { AGUARDANDO_UPLOAD, NA_FILA, PROCESSANDO, CONCLUIDO, FALHOU, EXPIRADO } = StatusVideo;

const FINAL: Record<TipoEventoVideo, Destino> = {
	UploadRecebido: "IGNORA",
	ProcessamentoIniciado: "IGNORA",
	VideoProcessado: "IGNORA",
	VideoFalhou: "IGNORA",
	Expirou: "PERMANECE",
};

/**
 * Máquina de status do vídeo como tabela (status × evento → destino), a mesma documentada no README.
 * A ordem dos eventos não é garantida: `VideoProcessado` antes de `ProcessamentoIniciado` vai direto a CONCLUIDO,
 * e o `ProcessamentoIniciado` que chega depois é ignorado.
 */
export const TRANSICOES: Record<StatusVideo, Record<TipoEventoVideo, Destino>> = {
	[AGUARDANDO_UPLOAD]: {
		UploadRecebido: NA_FILA,
		ProcessamentoIniciado: PROCESSANDO,
		VideoProcessado: CONCLUIDO,
		VideoFalhou: FALHOU,
		Expirou: EXPIRADO,
	},
	[NA_FILA]: {
		UploadRecebido: "PERMANECE",
		ProcessamentoIniciado: PROCESSANDO,
		VideoProcessado: CONCLUIDO,
		VideoFalhou: FALHOU,
		Expirou: "PERMANECE",
	},
	[PROCESSANDO]: {
		UploadRecebido: "PERMANECE",
		ProcessamentoIniciado: "CONTA_TENTATIVA",
		VideoProcessado: CONCLUIDO,
		VideoFalhou: FALHOU,
		Expirou: "PERMANECE",
	},
	[CONCLUIDO]: FINAL,
	[FALHOU]: FINAL,
	[EXPIRADO]: { ...FINAL, UploadRecebido: "IGNORA" },
};
