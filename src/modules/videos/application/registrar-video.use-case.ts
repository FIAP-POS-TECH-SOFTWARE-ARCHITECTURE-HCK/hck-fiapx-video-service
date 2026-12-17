import { Inject, Injectable } from "@nestjs/common";
import { extensaoValida } from "../domain/extensoes";
import { ContentTypeInvalido, ExtensaoNaoSuportada, TamanhoExcedido } from "../domain/erros";
import type { StatusVideo } from "../domain/status-video";
import { Video } from "../domain/video";
import { CONFIG_VIDEOS, type ConfigVideos } from "./config-videos";
import {
	ARMAZENAMENTO_VIDEOS,
	type ArmazenamentoVideos,
	CACHE_LISTAGEM,
	type CacheListagem,
	type UploadPreAssinado,
	VIDEOS_REPOSITORIO,
	type VideosRepositorio,
} from "./portas";

export type PedidoRegistro = {
	usuario: { id: string; email: string; nome: string };
	nomeArquivo: string;
	tamanhoBytes: number;
	contentType: string;
	correlacaoId: string;
};

export type VideoRegistrado = { videoId: string; status: StatusVideo; upload: UploadPreAssinado };

/**
 * Registra o vídeo em AGUARDANDO_UPLOAD e devolve o POST pré-assinado do S3. O arquivo nunca passa pela API:
 * o navegador envia direto ao bucket, e o evento do S3 avisa quando chegou.
 */
@Injectable()
export class RegistrarVideoUseCase {
	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(ARMAZENAMENTO_VIDEOS) private readonly armazenamento: ArmazenamentoVideos,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
		@Inject(CONFIG_VIDEOS) private readonly config: ConfigVideos,
	) {}

	async executar(pedido: PedidoRegistro): Promise<VideoRegistrado> {
		const extensao = extensaoValida(pedido.nomeArquivo);
		if (!extensao) throw new ExtensaoNaoSuportada();
		if (pedido.tamanhoBytes > this.config.tamanhoMaximoBytes) throw new TamanhoExcedido(this.config.tamanhoMaximoBytes);
		if (!pedido.contentType.toLowerCase().startsWith("video/")) throw new ContentTypeInvalido();

		const video = Video.criar({ ...pedido, extensao });
		await this.videos.criar(video);
		await this.cache.invalidar(pedido.usuario.id);

		// Metadata conforme o contrato §4: o processador lê daqui os dados do e-mail, sem consultar ninguém.
		const upload = await this.armazenamento.criarUpload({
			chave: video.chaveUpload,
			tamanhoMaximo: this.config.tamanhoMaximoBytes,
			contentType: pedido.contentType,
			metadata: {
				"correlacao-id": pedido.correlacaoId,
				"nome-arquivo": encodeURIComponent(pedido.nomeArquivo),
				email: pedido.usuario.email,
				nome: encodeURIComponent(pedido.usuario.nome),
			},
		});
		return { videoId: video.id, status: video.status, upload };
	}
}
