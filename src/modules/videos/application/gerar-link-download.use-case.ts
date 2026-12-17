import { Inject, Injectable } from "@nestjs/common";
import { VideoNaoConcluido, VideoNaoEncontrado } from "../domain/erros";
import { StatusVideo } from "../domain/status-video";
import {
	ARMAZENAMENTO_VIDEOS,
	type ArmazenamentoVideos,
	type LinkDownload,
	VIDEOS_REPOSITORIO,
	type VideosRepositorio,
} from "./portas";

/** URL pré-assinada (5 min) para baixar o zip direto do S3, só para o dono e só com o vídeo CONCLUIDO. */
@Injectable()
export class GerarLinkDownloadUseCase {
	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(ARMAZENAMENTO_VIDEOS) private readonly armazenamento: ArmazenamentoVideos,
	) {}

	async executar(usuarioId: string, id: string): Promise<LinkDownload> {
		const video = await this.videos.buscar(usuarioId, id);
		if (!video) throw new VideoNaoEncontrado();
		if (video.status !== StatusVideo.CONCLUIDO || !video.chaveZip) throw new VideoNaoConcluido();
		return this.armazenamento.gerarDownload(video.chaveZip, video.nomeArquivo);
	}
}
