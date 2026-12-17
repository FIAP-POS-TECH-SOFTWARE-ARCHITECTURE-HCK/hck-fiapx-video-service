import { Counter, Gauge } from "prom-client";
import { registroMetricas } from "./metricas";

export const transicoesVideos = new Counter({
	name: "fiapx_videos_transicoes_total",
	help: "Mudanças de status dos vídeos",
	labelNames: ["de", "para"] as const,
	registers: [registroMetricas],
});

export const falhasVideos = new Counter({
	name: "fiapx_videos_falhas_total",
	help: "Vídeos que terminaram em FALHOU, por código de falha",
	labelNames: ["codigo"] as const,
	registers: [registroMetricas],
});

/** Total de vídeos em cada status no banco (o mesmo valor em todas as réplicas: no painel, usar max, não sum). */
export const videosPorStatus = new Gauge({
	name: "fiapx_videos_por_status",
	help: "Vídeos em cada status",
	labelNames: ["status"] as const,
	registers: [registroMetricas],
});

/** Conta uma mudança de status; em FALHOU, conta também a falha pelo código. */
export function registrarTransicao(de: string, para: string, codigoFalha?: string | null, quantidade = 1): void {
	if (quantidade <= 0 || de === para) return;
	transicoesVideos.inc({ de, para }, quantidade);
	if (para === "FALHOU") falhasVideos.inc({ codigo: codigoFalha ?? "DESCONHECIDO" }, quantidade);
}
