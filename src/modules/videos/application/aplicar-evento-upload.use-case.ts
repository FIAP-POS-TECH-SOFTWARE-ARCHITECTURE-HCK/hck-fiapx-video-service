import { Inject, Injectable, Logger } from "@nestjs/common";
import type { UploadRecebido } from "../../../contratos/extrair-upload";
import { contarTransicao } from "./contar-transicao";
import { StatusVideo } from "../domain/status-video";
import {
	ARMAZENAMENTO_VIDEOS,
	type ArmazenamentoVideos,
	CACHE_LISTAGEM,
	type CacheListagem,
	type ResultadoEvento,
	VIDEOS_REPOSITORIO,
	type VideosRepositorio,
} from "./portas";

/**
 * O arquivo chegou ao S3: AGUARDANDO_UPLOAD → NA_FILA. A chave de idempotência é `s3:<chave>:<eTag>`.
 * Upload sem registro, ou que chegou depois de EXPIRADO, tem o objeto apagado (o processador encontra o
 * objeto ausente e encerra sem erro).
 */
@Injectable()
export class AplicarEventoUploadUseCase {
	private readonly logger = new Logger(AplicarEventoUploadUseCase.name);

	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(ARMAZENAMENTO_VIDEOS) private readonly armazenamento: ArmazenamentoVideos,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
	) {}

	async executar(upload: UploadRecebido, eTag: string): Promise<ResultadoEvento> {
		const resultado = await this.videos.aplicarEvento(`s3:${upload.chave}:${eTag}`, upload, (video) => ({
			resultado: video.transicionar({ tipo: "UploadRecebido" }),
		}));

		if (resultado.situacao === "INEXISTENTE") {
			this.logger.warn({ evento: "upload.sem_registro", videoId: upload.videoId });
			await this.armazenamento.apagar(upload.chave);
		} else if (resultado.situacao === "APLICADO") {
			if (resultado.video.status === StatusVideo.EXPIRADO) {
				this.logger.warn({ evento: "upload.apos_expirar", videoId: upload.videoId });
				await this.armazenamento.apagar(upload.chave);
			}
			if (resultado.resultado === "MUDOU") await this.cache.invalidar(upload.usuarioId);
		}
		contarTransicao(resultado);
		return resultado;
	}
}
