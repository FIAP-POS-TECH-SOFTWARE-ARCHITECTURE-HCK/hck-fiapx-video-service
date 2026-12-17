import { Inject, Injectable, Logger } from "@nestjs/common";
import type { EnvelopeEvento } from "../../mensageria/envelope";
import { contarTransicao } from "./contar-transicao";
import type { CodigoFalha, EventoVideo } from "../domain/status-video";
import {
	ARMAZENAMENTO_VIDEOS,
	type ArmazenamentoVideos,
	CACHE_LISTAGEM,
	type CacheListagem,
	type ResultadoEvento,
	VIDEOS_REPOSITORIO,
	type VideosRepositorio,
} from "./portas";

type PayloadProcessamento = {
	videoId: string;
	usuarioId: string;
	tentativa?: number;
	chaveZip?: string;
	tamanhoZipBytes?: number;
	quantidadeFrames?: number;
	duracaoProcessamentoMs?: number;
	codigo?: CodigoFalha;
	motivo?: string;
};

export type EventoProcessamento = EnvelopeEvento<PayloadProcessamento> & {
	tipo: "ProcessamentoIniciado" | "VideoProcessado" | "VideoFalhou";
};

function paraEventoVideo({ tipo, payload: p }: EventoProcessamento): EventoVideo {
	switch (tipo) {
		case "ProcessamentoIniciado":
			return { tipo, tentativa: p.tentativa! };
		case "VideoProcessado":
			return {
				tipo,
				chaveZip: p.chaveZip!,
				tamanhoZipBytes: p.tamanhoZipBytes!,
				quantidadeFrames: p.quantidadeFrames!,
				duracaoProcessamentoMs: p.duracaoProcessamentoMs!,
			};
		case "VideoFalhou":
			return { tipo, codigo: p.codigo!, motivo: p.motivo! };
	}
}

/**
 * Aplica um evento do processador (envelope já validado pelo contrato). Idempotente pelo `eventoId`.
 * `VideoProcessado` de um vídeo que não existe mais (excluído em NA_FILA) apaga o zip que ficou órfão.
 */
@Injectable()
export class AplicarEventoProcessamentoUseCase {
	private readonly logger = new Logger(AplicarEventoProcessamentoUseCase.name);

	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(ARMAZENAMENTO_VIDEOS) private readonly armazenamento: ArmazenamentoVideos,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
	) {}

	async executar(evento: EventoProcessamento): Promise<ResultadoEvento> {
		const { videoId, usuarioId, chaveZip } = evento.payload;
		const resultado = await this.videos.aplicarEvento(evento.eventoId, { usuarioId, videoId }, (video) => ({
			resultado: video.transicionar(paraEventoVideo(evento)),
		}));

		if (resultado.situacao === "INEXISTENTE") {
			this.logger.warn({ evento: "processamento.video_inexistente", tipo: evento.tipo, videoId });
			// Só a chave que o próprio vídeo teria: um evento nunca apaga o zip de outro vídeo.
			if (chaveZip && chaveZip === `zips/${usuarioId}/${videoId}.zip`) await this.armazenamento.apagar(chaveZip);
		} else if (resultado.situacao === "APLICADO" && resultado.resultado === "MUDOU") {
			await this.cache.invalidar(usuarioId);
		}
		contarTransicao(resultado);
		return resultado;
	}
}
