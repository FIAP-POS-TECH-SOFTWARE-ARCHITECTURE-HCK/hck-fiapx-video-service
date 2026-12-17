import { Inject, Injectable } from "@nestjs/common";
import { VideoEmProcessamento, VideoNaoEncontrado } from "../domain/erros";
import {
	ARMAZENAMENTO_VIDEOS,
	type ArmazenamentoVideos,
	CACHE_LISTAGEM,
	type CacheListagem,
	VIDEOS_REPOSITORIO,
	type VideosRepositorio,
} from "./portas";

/**
 * Apaga o original, o zip e o registro. Em PROCESSANDO responde 409: o processador ainda usa os arquivos.
 * Os objetos saem antes da linha; se algo falhar no meio, repetir o DELETE termina o serviço.
 */
@Injectable()
export class ExcluirVideoUseCase {
	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(ARMAZENAMENTO_VIDEOS) private readonly armazenamento: ArmazenamentoVideos,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
	) {}

	async executar(usuarioId: string, id: string): Promise<void> {
		const video = await this.videos.buscar(usuarioId, id);
		if (!video) throw new VideoNaoEncontrado();
		if (!video.podeExcluir()) throw new VideoEmProcessamento();

		await this.armazenamento.apagar(video.chaveUpload);
		if (video.chaveZip) await this.armazenamento.apagar(video.chaveZip);
		// A exclusão no banco confere o status de novo: o processamento pode ter começado depois da leitura.
		if (!(await this.videos.excluir(usuarioId, id))) {
			throw (await this.videos.buscar(usuarioId, id)) ? new VideoEmProcessamento() : new VideoNaoEncontrado();
		}
		await this.cache.invalidar(usuarioId);
	}
}
