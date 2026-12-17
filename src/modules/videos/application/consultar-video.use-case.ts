import { Inject, Injectable } from "@nestjs/common";
import { VideoNaoEncontrado } from "../domain/erros";
import { VIDEOS_REPOSITORIO, type VideosRepositorio } from "./portas";
import { paraDetalhe, type VideoDetalhe } from "./representacao";

@Injectable()
export class ConsultarVideoUseCase {
	constructor(@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio) {}

	async executar(usuarioId: string, id: string): Promise<VideoDetalhe> {
		const video = await this.videos.buscar(usuarioId, id);
		if (!video) throw new VideoNaoEncontrado();
		return paraDetalhe(video);
	}
}
