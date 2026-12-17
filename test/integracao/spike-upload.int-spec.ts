import { S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { randomUUID } from "node:crypto";
import { criarClienteAws } from "../../src/common/aws/criar-cliente-aws";
import { validarEventoS3 } from "../../src/contratos/contratos";
import { ehEventoDeTesteS3 } from "../../src/contratos/extrair-upload";
import { criarRecursosAws, receberUma, RecursosAws } from "../helpers/aws-recursos";
import { configurarAmbienteAws, iniciarMiniStack, MiniStackIniciado } from "../helpers/ministack";

async function enviarPorPostPreAssinado(s3: S3Client, bucket: string, chave: string, bytes: number): Promise<Response> {
	const { url, fields } = await createPresignedPost(s3, {
		Bucket: bucket,
		Key: chave,
		Conditions: [["content-length-range", 1, 1024]],
		Fields: { "Content-Type": "video/mp4" },
		Expires: 900,
	});
	const formulario = new FormData();
	Object.entries(fields).forEach(([campo, valor]) => formulario.append(campo, valor));
	formulario.append("file", new Blob([Buffer.alloc(bytes, 1)], { type: "video/mp4" }), "video.mp4");
	return fetch(url, { method: "POST", body: formulario });
}

function publicarEvento(sns: SNSClient, topicoArn: string, tipo: string, origem: string): Promise<unknown> {
	const corpo = {
		eventoId: randomUUID(),
		tipo,
		versao: 1,
		ocorridoEm: new Date().toISOString(),
		origem,
		correlacaoId: "spike",
		payload: {},
	};
	return sns.send(
		new PublishCommand({
			TopicArn: topicoArn,
			Message: JSON.stringify(corpo),
			MessageAttributes: {
				tipo: { DataType: "String", StringValue: tipo },
				origem: { DataType: "String", StringValue: origem },
			},
		}),
	);
}

/** Recebe o próximo evento de upload da fila, descartando o s3:TestEvent que a AWS manda ao configurar a notificação. */
async function receberEventoUpload(filaUrl: string, timeoutMs: number): Promise<{ evento: any; descartouTeste: boolean }> {
	let descartouTeste = false;
	const limite = Date.now() + timeoutMs;
	while (Date.now() < limite) {
		const mensagem = await receberUma(filaUrl, limite - Date.now());
		if (!mensagem) break;
		const evento = JSON.parse(mensagem.Body!);
		expect(validarEventoS3(evento).erros).toEqual([]);
		if (!ehEventoDeTesteS3(evento)) return { evento, descartouTeste };
		descartouTeste = true;
	}
	throw new Error(`nenhum evento de upload em ${timeoutMs} ms`);
}

describe("spike: upload pré-assinado → S3 → SNS → SQS no MiniStack", () => {
	let ministack: MiniStackIniciado;
	let recursos: RecursosAws;
	let s3: S3Client;
	let sns: SNSClient;

	beforeAll(async () => {
		ministack = await iniciarMiniStack();
		configurarAmbienteAws(ministack.endpoint);
		recursos = await criarRecursosAws();
		s3 = criarClienteAws(S3Client);
		sns = criarClienteAws(SNSClient);
	});

	afterAll(async () => {
		await ministack?.container.stop();
	});

	it("cria os recursos do contrato com os nomes do ambiente local", () => {
		expect(recursos.bucket).toMatch(/^hck-fiapx-videos-local-\d{12}$/);
		expect(recursos.filas.processamento).toContain("hck-fiapx-processamento-local");
		expect(recursos.filas.notificacaoDlq).toContain("hck-fiapx-notificacao-local-dlq");
		expect(recursos.topicos.eventos).toContain("hck-fiapx-eventos-local");
		expect(recursos.tabelaNotificacoes).toBe("hck-fiapx-notificacoes-local");
	});

	it("pode recriar os recursos sem erro e sem mudar nomes (idempotente)", async () => {
		await expect(criarRecursosAws()).resolves.toEqual(recursos);
	});

	const chave = `uploads/${randomUUID()}/${randomUUID()}.mp4`;

	it("aceita o POST pré-assinado de 10 bytes com 204", async () => {
		const resposta = await enviarPorPostPreAssinado(s3, recursos.bucket, chave, 10);
		expect(resposta.status).toBe(204);
	});

	it("entrega o evento do S3 nas filas de processamento e de upload-eventos, válido no contrato", async () => {
		const recebidos = await Promise.all([
			receberEventoUpload(recursos.filas.processamento, 10_000),
			receberEventoUpload(recursos.filas.uploadEventos, 10_000),
		]);
		for (const { evento } of recebidos) {
			expect(evento.Records[0].eventName).toMatch(/^ObjectCreated:/);
			expect(evento.Records[0].s3.object.key).toBe(chave);
			expect(evento.Records[0].s3.object.size).toBe(10);
		}
	});

	it("rejeita o POST acima do limite com 400 EntityTooLarge", async () => {
		const resposta = await enviarPorPostPreAssinado(s3, recursos.bucket, `uploads/${randomUUID()}/${randomUUID()}.mp4`, 1025);
		expect(resposta.status).toBe(400);
		expect(await resposta.text()).toContain("EntityTooLarge");
	});

	it("entrega VideoFalhou em video-eventos e em notificacao", async () => {
		await publicarEvento(sns, recursos.topicos.eventos, "VideoFalhou", "processor");
		const [video, notificacao] = await Promise.all([
			receberUma(recursos.filas.videoEventos, 10_000),
			receberUma(recursos.filas.notificacao, 10_000),
		]);
		expect(JSON.parse(video!.Body!).tipo).toBe("VideoFalhou");
		expect(JSON.parse(notificacao!.Body!).tipo).toBe("VideoFalhou");
	});

	it("entrega ProcessamentoIniciado só em video-eventos (FilterPolicy)", async () => {
		await publicarEvento(sns, recursos.topicos.eventos, "ProcessamentoIniciado", "processor");
		const [video, notificacao] = await Promise.all([
			receberUma(recursos.filas.videoEventos, 10_000),
			receberUma(recursos.filas.notificacao, 3_000),
		]);
		expect(JSON.parse(video!.Body!).tipo).toBe("ProcessamentoIniciado");
		expect(notificacao).toBeUndefined();
	});
});
