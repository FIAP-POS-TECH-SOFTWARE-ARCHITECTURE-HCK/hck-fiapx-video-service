import { Inject, Injectable, Logger } from "@nestjs/common";
import type { UploadRecebido } from "../../../contratos/extrair-upload";
import { criarEnvelope } from "../../mensageria/envelope";
import type { Video } from "../domain/video";
import { contarTransicao } from "./contar-transicao";
import { CACHE_LISTAGEM, type CacheListagem, type ResultadoEvento, VIDEOS_REPOSITORIO, type VideosRepositorio } from "./portas";

export const MOTIVO_ESGOTOU_TENTATIVAS = "Não foi possível processar o vídeo depois de 3 tentativas.";

/** `VideoFalhou` com os dados do e-mail guardados na linha do vídeo: o notification não precisa consultar ninguém. */
function eventoFalha(video: Video) {
	const d = video.paraDados();
	return criarEnvelope(
		"VideoFalhou",
		{
			videoId: d.id,
			usuarioId: d.usuarioId,
			codigo: "ESGOTOU_TENTATIVAS",
			motivo: MOTIVO_ESGOTOU_TENTATIVAS,
			email: d.emailUsuario,
			nome: d.nomeUsuario,
			nomeArquivo: d.nomeArquivo,
		},
		"video",
		d.correlacaoId,
	);
}

/**
 * Mensagem que esgotou as tentativas do processador (DLQ de processamento): FALHOU/ESGOTOU_TENTATIVAS e `VideoFalhou`
 * no outbox, na mesma transação. Se o vídeo já terminou (o processador concluiu e caiu antes de apagar a mensagem),
 * nada muda e nenhum e-mail sai. A chave `dlq:<chave>:<eTag>` não colide com a do evento de upload, que é o mesmo JSON.
 */
@Injectable()
export class TratarFalhaDefinitivaUseCase {
	private readonly logger = new Logger(TratarFalhaDefinitivaUseCase.name);

	constructor(
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
		@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem,
	) {}

	async executar(upload: UploadRecebido, eTag: string): Promise<ResultadoEvento> {
		const resultado = await this.videos.aplicarEvento(`dlq:${upload.chave}:${eTag}`, upload, (video) => {
			const mudou = video.transicionar({ tipo: "VideoFalhou", codigo: "ESGOTOU_TENTATIVAS", motivo: MOTIVO_ESGOTOU_TENTATIVAS });
			return mudou === "MUDOU" ? { resultado: mudou, publicar: eventoFalha(video) } : { resultado: mudou };
		});

		if (resultado.situacao === "INEXISTENTE") {
			this.logger.warn({ evento: "dlq.video_inexistente", videoId: upload.videoId });
		} else if (resultado.situacao === "APLICADO" && resultado.resultado === "MUDOU") {
			this.logger.warn({ evento: "dlq.esgotou_tentativas", videoId: upload.videoId });
			await this.cache.invalidar(upload.usuarioId);
		}
		contarTransicao(resultado);
		return resultado;
	}
}
