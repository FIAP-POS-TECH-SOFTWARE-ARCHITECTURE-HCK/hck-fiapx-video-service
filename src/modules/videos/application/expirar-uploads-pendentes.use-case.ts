import { Inject, Injectable, Logger } from "@nestjs/common";
import { registrarTransicao } from "../../../common/metrics/metricas-video";
import { StatusVideo } from "../domain/status-video";
import { CONFIG_VIDEOS, type ConfigVideos } from "./config-videos";
import { CACHE_LISTAGEM, type CacheListagem, VIDEOS_REPOSITORIO, type VideosRepositorio } from "./portas";

/**
 * Vídeo registrado e nunca enviado: depois de PRAZO_UPLOAD_MINUTOS em AGUARDANDO_UPLOAD vira EXPIRADO.
 * Se o arquivo chegar depois, o consumidor de upload apaga o objeto.
 */
@Injectable()
export class ExpirarUploadsPendentesUseCase {
	private readonly logger = new Logger(ExpirarUploadsPendentesUseCase.name);

	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
		@Inject(CONFIG_VIDEOS) private readonly config: ConfigVideos,
	) {}

	/** Devolve quantos expirou; 0 também quando outra réplica está rodando o job. */
	async executar(agora = new Date()): Promise<number> {
		const limite = new Date(agora.getTime() - this.config.prazoUploadMinutos * 60_000);
		const expirados = await this.videos.expirarPendentes(limite);
		if (!expirados || expirados.length === 0) return 0;

		for (const usuarioId of new Set(expirados.map((v) => v.usuarioId))) await this.cache.invalidar(usuarioId);
		registrarTransicao(StatusVideo.AGUARDANDO_UPLOAD, StatusVideo.EXPIRADO, null, expirados.length);
		this.logger.log({ evento: "upload.expirados", quantidade: expirados.length });
		return expirados.length;
	}
}
