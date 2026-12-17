import { Inject, Injectable, Logger } from "@nestjs/common";
import {
	ARMAZENAMENTO_VIDEOS,
	type ArmazenamentoVideos,
	CACHE_LISTAGEM,
	type CacheListagem,
	VIDEOS_REPOSITORIO,
	type VideosRepositorio,
} from "./portas";

/**
 * Conta excluída no auth (`UsuarioExcluido`): apaga originais, zips, registros (com o e-mail e o nome guardados) e o cache.
 * Os objetos saem primeiro: se o S3 falhar, a mensagem volta e tudo é tentado de novo; só depois a chave do evento é registrada.
 */
@Injectable()
export class ExcluirDadosUsuarioUseCase {
	private readonly logger = new Logger(ExcluirDadosUsuarioUseCase.name);

	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(ARMAZENAMENTO_VIDEOS) private readonly armazenamento: ArmazenamentoVideos,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
	) {}

	async executar(usuarioId: string, eventoId: string): Promise<void> {
		await this.armazenamento.apagarPrefixo(`uploads/${usuarioId}/`);
		await this.armazenamento.apagarPrefixo(`zips/${usuarioId}/`);
		if (await this.videos.excluirDoUsuario(usuarioId, eventoId)) {
			this.logger.log({ evento: "usuario.dados_excluidos", usuarioId });
		}
		await this.cache.invalidar(usuarioId);
	}
}
