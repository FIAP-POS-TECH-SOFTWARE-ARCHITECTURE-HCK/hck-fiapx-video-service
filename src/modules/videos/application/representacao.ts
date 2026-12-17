import type { StatusVideo } from "../domain/status-video";
import type { Video } from "../domain/video";

/** Formatos de resposta da API (`VideoResumo` na listagem, `VideoDetalhe` na consulta). */
export type VideoResumo = {
	id: string;
	nomeArquivo: string;
	status: StatusVideo;
	tamanhoBytes: number;
	quantidadeFrames: number | null;
	criadoEm: string;
	atualizadoEm: string;
	erro: { codigo: string; motivo: string } | null;
};

export type VideoDetalhe = VideoResumo & { duracaoProcessamentoMs: number | null; tentativas: number };

export type PaginaVideos = { itens: VideoResumo[]; pagina: number; tamanho: number; total: number };

export function paraResumo(video: Video): VideoResumo {
	const d = video.paraDados();
	return {
		id: d.id,
		nomeArquivo: d.nomeArquivo,
		status: d.status,
		tamanhoBytes: d.tamanhoBytes,
		quantidadeFrames: d.quantidadeFrames,
		criadoEm: d.criadoEm.toISOString(),
		atualizadoEm: d.atualizadoEm.toISOString(),
		erro: d.erroCodigo ? { codigo: d.erroCodigo, motivo: d.erroMotivo ?? "" } : null,
	};
}

export function paraDetalhe(video: Video): VideoDetalhe {
	const d = video.paraDados();
	return { ...paraResumo(video), duracaoProcessamentoMs: d.duracaoProcessamentoMs, tentativas: d.tentativas };
}
