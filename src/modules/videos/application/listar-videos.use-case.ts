import { Inject, Injectable } from "@nestjs/common";
import { CACHE_LISTAGEM, type CacheListagem, VIDEOS_REPOSITORIO, type VideosRepositorio } from "./portas";
import { type PaginaVideos, paraResumo } from "./representacao";

/** Lista os vídeos do usuário, mais novos primeiro. Lê do cache (30 s); sem cache, do banco. */
@Injectable()
export class ListarVideosUseCase {
	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
	) {}

	async executar(usuarioId: string, pagina: number, tamanho: number): Promise<PaginaVideos> {
		const emCache = await this.cache.obter(usuarioId, pagina, tamanho);
		if (emCache) return emCache;

		const { itens, total } = await this.videos.listar(usuarioId, pagina, tamanho);
		const resposta: PaginaVideos = { itens: itens.map(paraResumo), pagina, tamanho, total };
		await this.cache.guardar(usuarioId, pagina, tamanho, resposta);
		return resposta;
	}
}
