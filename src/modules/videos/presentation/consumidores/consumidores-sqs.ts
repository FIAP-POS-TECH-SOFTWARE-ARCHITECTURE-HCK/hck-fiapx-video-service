import type { SQSClient } from "@aws-sdk/client-sqs";
import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { ConsumidorSqs } from "../../../mensageria/consumidor-sqs";
import { ProcessamentoDlqConsumidor } from "./processamento-dlq.consumidor";
import { UploadEventosConsumidor } from "./upload-eventos.consumidor";
import { VideoEventosConsumidor } from "./video-eventos.consumidor";

export const CLIENTE_SQS = Symbol("ClienteSqs");
export const FILAS_VIDEO = Symbol("FilasVideo");

export type FilasVideo = { uploadEventos: string; videoEventos: string; processamentoDlq: string };

const VARIAVEIS: Record<keyof FilasVideo, string> = {
	uploadEventos: "SQS_UPLOAD_EVENTOS_URL",
	videoEventos: "SQS_VIDEO_EVENTOS_URL",
	processamentoDlq: "SQS_PROCESSAMENTO_DLQ_URL",
};

/** URLs das três filas; sem alguma delas o serviço não sobe (ficaria sem atualizar o status). */
export function lerFilasVideo(ambiente: NodeJS.ProcessEnv = process.env): FilasVideo {
	const faltando = Object.values(VARIAVEIS).filter((nome) => !ambiente[nome]);
	if (faltando.length > 0) throw new Error(`Filas não configuradas: ${faltando.join(", ")}`);
	return {
		uploadEventos: ambiente.SQS_UPLOAD_EVENTOS_URL!,
		videoEventos: ambiente.SQS_VIDEO_EVENTOS_URL!,
		processamentoDlq: ambiente.SQS_PROCESSAMENTO_DLQ_URL!,
	};
}

/** Começa a consumir as filas do video-service quando a aplicação sobe e para (esperando o que está em andamento) ao desligar. */
@Injectable()
export class ConsumidoresSqs implements OnApplicationBootstrap, OnModuleDestroy {
	private readonly consumidores: ConsumidorSqs[] = [];

	constructor(
		@Inject(CLIENTE_SQS) private readonly sqs: SQSClient,
		@Inject(FILAS_VIDEO) private readonly filas: FilasVideo,
		private readonly uploads: UploadEventosConsumidor,
		private readonly eventos: VideoEventosConsumidor,
		private readonly dlq: ProcessamentoDlqConsumidor,
	) {}

	onApplicationBootstrap(): void {
		const iniciar = (filaUrl: string, tratar: (corpo: unknown) => Promise<void>, concorrencia: number) => {
			const consumidor = new ConsumidorSqs(this.sqs);
			consumidor.iniciar(filaUrl, tratar, { concorrencia, visibilidadeSegundos: 60 });
			this.consumidores.push(consumidor);
		};
		iniciar(this.filas.uploadEventos, (corpo) => this.uploads.tratar(corpo), 5);
		iniciar(this.filas.videoEventos, (corpo) => this.eventos.tratar(corpo), 5);
		iniciar(this.filas.processamentoDlq, (corpo) => this.dlq.tratar(corpo), 1);
	}

	async onModuleDestroy(): Promise<void> {
		await Promise.all(this.consumidores.map((c) => c.parar()));
	}
}
