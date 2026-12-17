import { ReceiveMessageCommand, type SQSClient } from "@aws-sdk/client-sqs";
import { ConsumidoresSqs, type FilasVideo, lerFilasVideo } from "./consumidores-sqs";
import type { ProcessamentoDlqConsumidor } from "./processamento-dlq.consumidor";
import type { UploadEventosConsumidor } from "./upload-eventos.consumidor";
import type { VideoEventosConsumidor } from "./video-eventos.consumidor";

const FILAS: FilasVideo = {
	uploadEventos: "http://sqs/upload-eventos",
	videoEventos: "http://sqs/video-eventos",
	processamentoDlq: "http://sqs/processamento-dlq",
};

describe("lerFilasVideo", () => {
	it("lê as três URLs do ambiente", () => {
		expect(
			lerFilasVideo({
				SQS_UPLOAD_EVENTOS_URL: FILAS.uploadEventos,
				SQS_VIDEO_EVENTOS_URL: FILAS.videoEventos,
				SQS_PROCESSAMENTO_DLQ_URL: FILAS.processamentoDlq,
			}),
		).toEqual(FILAS);
	});

	it("sem alguma delas não sobe, dizendo quais faltam", () => {
		expect(() => lerFilasVideo({ SQS_UPLOAD_EVENTOS_URL: "x" })).toThrow(
			"Filas não configuradas: SQS_VIDEO_EVENTOS_URL, SQS_PROCESSAMENTO_DLQ_URL",
		);
	});
});

describe("ConsumidoresSqs", () => {
	it("na subida recebe das três filas, com 1 por vez na DLQ, e para no desligamento", async () => {
		const filasConsultadas = new Map<string, number>();
		const send = jest.fn(async (comando: unknown, opcoes?: { abortSignal?: AbortSignal }) => {
			if (comando instanceof ReceiveMessageCommand) {
				filasConsultadas.set(comando.input.QueueUrl!, comando.input.MaxNumberOfMessages!);
				await new Promise((resolve, reject) => {
					const t = setTimeout(resolve, 10);
					opcoes?.abortSignal?.addEventListener("abort", () => (clearTimeout(t), reject(new Error("abortado"))));
				});
			}
			return {};
		});
		const consumidores = new ConsumidoresSqs(
			{ send } as unknown as SQSClient,
			FILAS,
			{} as UploadEventosConsumidor,
			{} as VideoEventosConsumidor,
			{} as ProcessamentoDlqConsumidor,
		);

		consumidores.onApplicationBootstrap();
		await new Promise((r) => setTimeout(r, 5));
		await consumidores.onModuleDestroy();

		expect(Object.fromEntries(filasConsultadas)).toEqual({
			[FILAS.uploadEventos]: 5,
			[FILAS.videoEventos]: 5,
			[FILAS.processamentoDlq]: 1,
		});
		const chamadas = send.mock.calls.length;
		await new Promise((r) => setTimeout(r, 30));
		expect(send.mock.calls.length).toBe(chamadas);
	});
});
