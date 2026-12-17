import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression, Interval } from "@nestjs/schedule";
import { videosPorStatus } from "../../../common/metrics/metricas-video";
import { ExpirarUploadsPendentesUseCase } from "../application/expirar-uploads-pendentes.use-case";
import { VIDEOS_REPOSITORIO, type VideosRepositorio } from "../application/portas";
import { StatusVideo } from "../domain/status-video";

/** Tarefas periódicas do serviço. Erro numa execução só é logado: a próxima tenta de novo. */
@Injectable()
export class AgendadorVideos {
	private readonly logger = new Logger(AgendadorVideos.name);

	constructor(
		private readonly expirarUploads: ExpirarUploadsPendentesUseCase,
		@Inject(VIDEOS_REPOSITORIO) private readonly videos: VideosRepositorio,
	) {}

	@Cron(CronExpression.EVERY_5_MINUTES)
	async expirarPendentes(): Promise<void> {
		try {
			await this.expirarUploads.executar();
		} catch (erro) {
			this.logger.error({ evento: "agendador.falha_expiracao", erro: (erro as Error).message });
		}
	}

	/** Atualiza `fiapx_videos_por_status` a cada 30 s (status sem vídeo fica em 0). */
	@Interval(30_000)
	async atualizarContagemPorStatus(): Promise<void> {
		try {
			const contagem = await this.videos.contarPorStatus();
			for (const status of Object.values(StatusVideo)) videosPorStatus.set({ status }, contagem[status] ?? 0);
		} catch (erro) {
			this.logger.error({ evento: "agendador.falha_contagem", erro: (erro as Error).message });
		}
	}
}
