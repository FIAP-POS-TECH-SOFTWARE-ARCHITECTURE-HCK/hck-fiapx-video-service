import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { GetQueueAttributesCommand, SQSClient } from "@aws-sdk/client-sqs";
import { Logger } from "@nestjs/common";
import {
	filasParaMetricas,
	gaugeFilaIdade,
	gaugeFilaMensagens,
	INTERVALO_FILAS_MS,
	MetricasFilas,
	TRAVA_METRICAS_FILAS,
} from "./metricas-filas";

const URL_DLQ = "http://localhost:4566/000000000000/hck-fiapx-processamento-local-dlq";

const valores = async (g: typeof gaugeFilaMensagens | typeof gaugeFilaIdade) =>
	Object.fromEntries((await g.get()).values.map((v) => [Object.values(v.labels).join("|"), v.value]));

function criar(opcoes: { trava?: boolean } = {}) {
	const sqs = new SQSClient({ region: "us-east-1", credentials: { accessKeyId: "t", secretAccessKey: "t" } });
	const cw = new CloudWatchClient({ region: "us-east-1", credentials: { accessKeyId: "t", secretAccessKey: "t" } });
	const sqsSend = jest.spyOn(sqs, "send") as unknown as jest.Mock;
	const cwSend = jest.spyOn(cw, "send") as unknown as jest.Mock;
	sqsSend.mockImplementation(async (cmd: GetQueueAttributesCommand) => {
		const nome = cmd.input.QueueUrl!.split("/").pop();
		return {
			Attributes: {
				ApproximateNumberOfMessages: nome === "hck-fiapx-processamento-local" ? "4" : "0",
				ApproximateNumberOfMessagesNotVisible: "2",
			},
		};
	});
	cwSend.mockResolvedValue({
		MetricDataResults: [{ Id: "q0", Timestamps: [new Date(), new Date(Date.now() - 60_000)], Values: [12, 30] }],
	});
	const comTrava = jest.fn(async (fn: () => Promise<void>) => {
		if (opcoes.trava === false) return false;
		await fn();
		return true;
	});
	const metricas = new MetricasFilas(sqs, cw, filasParaMetricas(URL_DLQ), comTrava);
	return { metricas, sqsSend, cwSend, comTrava };
}

describe("filasParaMetricas", () => {
	it("deriva as 8 filas (4 + DLQs) da URL da DLQ do processamento, com nome sem prefixo e sem ambiente", () => {
		const filas = filasParaMetricas(URL_DLQ);
		expect(filas.map((f) => f.nome)).toEqual([
			"processamento",
			"processamento-dlq",
			"upload-eventos",
			"upload-eventos-dlq",
			"video-eventos",
			"video-eventos-dlq",
			"notificacao",
			"notificacao-dlq",
		]);
		expect(filas[0]).toEqual({
			nome: "processamento",
			url: "http://localhost:4566/000000000000/hck-fiapx-processamento-local",
			nomeCompleto: "hck-fiapx-processamento-local",
		});
		expect(filas[1].nomeCompleto).toBe("hck-fiapx-processamento-local-dlq");
	});

	it("sem URL, ou URL fora do padrão, não há filas", () => {
		expect(filasParaMetricas(undefined)).toEqual([]);
		expect(filasParaMetricas("http://x/y/outra-fila")).toEqual([]);
	});
});

describe("MetricasFilas", () => {
	let warn: jest.SpyInstance;

	beforeEach(() => {
		warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
		jest.spyOn(Logger.prototype, "error").mockImplementation();
		gaugeFilaMensagens.reset();
		gaugeFilaIdade.reset();
	});

	afterEach(() => jest.restoreAllMocks());

	it("usa a trava 7002 e o intervalo de 30 s", () => {
		expect(TRAVA_METRICAS_FILAS).toBe(7002);
		expect(INTERVALO_FILAS_MS).toBe(30_000);
	});

	it("GetQueueAttributes com 4 mensagens → gauge visiveis = 4 para processamento (e em_voo)", async () => {
		const { metricas } = criar();

		await metricas.atualizar();

		const g = await valores(gaugeFilaMensagens);
		expect(g["processamento|visiveis"]).toBe(4);
		expect(g["processamento|em_voo"]).toBe(2);
		expect(g["processamento-dlq|visiveis"]).toBe(0);
		expect(Object.keys(g)).toHaveLength(16);
	});

	it("preenche a idade da mensagem mais antiga com o ponto mais recente do CloudWatch (não o máximo da janela)", async () => {
		const { metricas } = criar();

		await metricas.atualizar();

		expect((await valores(gaugeFilaIdade))["processamento"]).toBe(12);
	});

	it("CloudWatch AccessDenied: só a idade fica sem valor, e o aviso sai uma vez", async () => {
		const { metricas, cwSend } = criar();
		cwSend.mockRejectedValue(Object.assign(new Error("not authorized"), { name: "AccessDenied" }));

		await metricas.atualizar();
		await metricas.atualizar();

		expect((await gaugeFilaIdade.get()).values).toEqual([]);
		expect((await valores(gaugeFilaMensagens))["processamento|visiveis"]).toBe(4);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.objectContaining({ evento: "metricas_filas.cloudwatch_indisponivel" }));
	});

	it("outra réplica com a trava: não consulta nada", async () => {
		const { metricas, sqsSend, cwSend } = criar({ trava: false });

		await metricas.atualizar();

		expect(sqsSend).not.toHaveBeenCalled();
		expect(cwSend).not.toHaveBeenCalled();
	});

	it("falha numa fila só é logada e não derruba as outras nem o job", async () => {
		const { metricas, sqsSend } = criar();
		sqsSend.mockRejectedValueOnce(new Error("sqs fora"));

		await expect(metricas.atualizar()).resolves.toBeUndefined();

		expect(Logger.prototype.error).toHaveBeenCalledWith(expect.objectContaining({ evento: "metricas_filas.falha_fila" }));
		expect((await valores(gaugeFilaMensagens))["notificacao|visiveis"]).toBe(0);
	});

	it("fila que falha perde a série (não mantém o valor velho), as outras seguem", async () => {
		const { metricas, sqsSend } = criar();
		await metricas.atualizar();
		sqsSend.mockImplementation(async (cmd: GetQueueAttributesCommand) => {
			if (cmd.input.QueueUrl!.endsWith("hck-fiapx-processamento-local")) throw new Error("sqs fora");
			return { Attributes: { ApproximateNumberOfMessages: "1", ApproximateNumberOfMessagesNotVisible: "0" } };
		});

		await metricas.atualizar();

		const g = await valores(gaugeFilaMensagens);
		expect(g["processamento|visiveis"]).toBeUndefined();
		expect(g["processamento|em_voo"]).toBeUndefined();
		expect(g["notificacao|visiveis"]).toBe(1);
	});

	it("sem filas configuradas, avisa uma vez na criação", () => {
		new MetricasFilas(new SQSClient({}), new CloudWatchClient({}), [], jest.fn());
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.objectContaining({ evento: "metricas_filas.sem_filas" }));
	});

	it("sem filas configuradas não faz nada", async () => {
		const { comTrava } = criar();
		await new MetricasFilas(new SQSClient({}), new CloudWatchClient({}), [], comTrava).atualizar();
		expect(comTrava).not.toHaveBeenCalled();
	});
});
