import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedRedisContainer } from "@testcontainers/redis";
import { defineFeature, loadFeature } from "jest-cucumber";
import { join } from "node:path";
import request from "supertest";
import { AppModule } from "../../src/app.module";
import { configurarApp } from "../../src/app.setup";
import { CHAVE_VERIFICACAO_JWT, CONFIG_JWT } from "../../src/common/auth/jwt.guard";
import { criarClienteAws } from "../../src/common/aws/criar-cliente-aws";
import { criarEnvelope, type TipoEvento } from "../../src/modules/mensageria/envelope";
import { validarEnvelope } from "../../src/modules/mensageria/validador-contratos";
import { exemplo } from "../helpers/consumidores-em-memoria";
import { criarRecursosAws, receberUma, type RecursosAws } from "../helpers/aws-recursos";
import { configurarAmbienteAws, iniciarMiniStack, type MiniStackIniciado } from "../helpers/ministack";
import { iniciarPostgres } from "../helpers/postgres";
import { aplicarMigrations } from "../helpers/prisma";
import { iniciarRedis } from "../helpers/redis";
import { chaveVerificacaoTeste, emitirToken, ISSUER_TESTE, MARIA } from "../helpers/tokens";

// Sistema inteiro do video-service (HTTP, consumidores e outbox) com Postgres, Redis e MiniStack de verdade.
// O processador é simulado: os testes publicam no tópico de eventos o que ele publicaria.

const funcionalidade = loadFeature(join(__dirname, "..", "bdd", "features", "ciclo-video.feature"));

defineFeature(funcionalidade, (cenario) => {
	let postgres: StartedPostgreSqlContainer;
	let redis: StartedRedisContainer;
	let ministack: MiniStackIniciado;
	let recursos: RecursosAws;
	let app: INestApplication;

	let token: string;
	let videoId: string;
	let chaveUpload: string;

	beforeAll(async () => {
		[postgres, redis, ministack] = await Promise.all([iniciarPostgres("fiapx_video_bdd"), iniciarRedis(), iniciarMiniStack()]);
		configurarAmbienteAws(ministack.endpoint);
		aplicarMigrations();
		recursos = await criarRecursosAws();
		Object.assign(process.env, {
			OUTBOX_INTERVALO_MS: "200",
			S3_BUCKET_VIDEOS: recursos.bucket,
			SNS_TOPICO_EVENTOS_ARN: recursos.topicos.eventos,
			SQS_UPLOAD_EVENTOS_URL: recursos.filas.uploadEventos,
			SQS_VIDEO_EVENTOS_URL: recursos.filas.videoEventos,
			SQS_PROCESSAMENTO_DLQ_URL: recursos.filas.processamentoDlq,
		});
		const modulo = await Test.createTestingModule({ imports: [AppModule] })
			.overrideProvider(CHAVE_VERIFICACAO_JWT)
			.useValue(chaveVerificacaoTeste)
			.overrideProvider(CONFIG_JWT)
			.useValue({ issuer: ISSUER_TESTE })
			.compile();
		app = configurarApp(modulo.createNestApplication({ logger: false }));
		await app.init();
	});

	afterAll(async () => {
		await app?.close();
		await Promise.all([postgres?.stop(), redis?.stop(), ministack?.container.stop()]);
	});

	const http = () => request(app.getHttpServer());

	async function statusAtual(): Promise<{ status: string; erro: { codigo: string } | null }> {
		const resposta = await http().get(`/api/videos/${videoId}`).set("Authorization", `Bearer ${token}`).expect(200);
		return resposta.body;
	}

	async function esperarStatus(esperado: string, timeoutMs = 20_000) {
		const limite = Date.now() + timeoutMs;
		let atual = await statusAtual();
		while (atual.status !== esperado && Date.now() < limite) {
			await new Promise((r) => setTimeout(r, 200));
			atual = await statusAtual();
		}
		expect(atual.status).toBe(esperado);
		return atual;
	}

	function publicarComoProcessador(tipo: TipoEvento, payload: Record<string, unknown>) {
		const evento = criarEnvelope(tipo, { videoId, usuarioId: MARIA.id, ...payload }, "processor", "corr-bdd");
		expect(validarEnvelope(evento).erros).toEqual([]);
		return criarClienteAws(SNSClient).send(
			new PublishCommand({
				TopicArn: recursos.topicos.eventos,
				Message: JSON.stringify(evento),
				MessageAttributes: {
					tipo: { DataType: "String", StringValue: tipo },
					origem: { DataType: "String", StringValue: "processor" },
					correlacaoId: { DataType: "String", StringValue: "corr-bdd" },
				},
			}),
		);
	}

	const autenticada = async () => {
		token = await emitirToken(MARIA);
	};

	async function registrarEEnviar(nomeArquivo: string) {
		const registro = await http()
			.post("/api/videos")
			.set("Authorization", `Bearer ${token}`)
			.send({ nomeArquivo, tamanhoBytes: 10, contentType: "video/mp4" })
			.expect(201);
		videoId = registro.body.videoId;
		chaveUpload = registro.body.upload.campos.key;
		const formulario = new FormData();
		for (const [campo, valor] of Object.entries<string>(registro.body.upload.campos)) formulario.append(campo, valor);
		formulario.append("file", new Blob([Buffer.alloc(10, 1)], { type: "video/mp4" }), nomeArquivo);
		const envio = await fetch(registro.body.upload.url, { method: "POST", body: formulario });
		expect(envio.status).toBe(204);
	}

	const ficaNoStatus = async (status: string) => {
		await esperarStatus(status);
	};

	const ficaComCodigo = async (status: string, codigo: string) => {
		expect((await esperarStatus(status)).erro?.codigo).toBe(codigo);
	};

	cenario("Vídeo processado com sucesso", ({ given, when, then, and }) => {
		given("que estou autenticada como Maria", autenticada);
		when(/^registro o vídeo "(.*)" e envio o arquivo ao S3 com o formulário recebido$/, registrarEEnviar);
		then(/^o vídeo fica "(.*)"$/, ficaNoStatus);
		when("o processador começa a processar o vídeo", () => publicarComoProcessador("ProcessamentoIniciado", { tentativa: 1 }));
		then(/^o vídeo fica "(.*)"$/, ficaNoStatus);
		when(/^o processador grava o zip com (\d+) frames$/, async (frames: string) => {
			const chaveZip = `zips/${MARIA.id}/${videoId}.zip`;
			await criarClienteAws(S3Client).send(new PutObjectCommand({ Bucket: recursos.bucket, Key: chaveZip, Body: "PK-frames" }));
			await publicarComoProcessador("VideoProcessado", {
				chaveZip,
				tamanhoZipBytes: 9,
				quantidadeFrames: Number(frames),
				duracaoProcessamentoMs: 1500,
				email: MARIA.email,
				nome: MARIA.nome,
				nomeArquivo: "aula.mp4",
			});
		});
		then(/^o vídeo fica "(.*)"$/, ficaNoStatus);
		and("consigo baixar o zip do vídeo", async () => {
			const link = await http().get(`/api/videos/${videoId}/download`).set("Authorization", `Bearer ${token}`).expect(200);
			const zip = await fetch(link.body.url);
			expect(zip.status).toBe(200);
			expect(await zip.text()).toBe("PK-frames");
			expect(zip.headers.get("content-disposition")).toContain('filename="aula-frames.zip"');
		});
	});

	cenario("Vídeo inválido", ({ given, when, and, then }) => {
		given("que estou autenticada como Maria", autenticada);
		when(/^registro o vídeo "(.*)" e envio o arquivo ao S3 com o formulário recebido$/, registrarEEnviar);
		and("o processador informa que o arquivo não contém vídeo", async () => {
			await esperarStatus("NA_FILA");
			await publicarComoProcessador("VideoFalhou", {
				codigo: "FORMATO_INVALIDO",
				motivo: "O arquivo enviado não contém um stream de vídeo reconhecível.",
				email: MARIA.email,
				nome: MARIA.nome,
				nomeArquivo: "nao-e-video.mp4",
			});
		});
		then(/^o vídeo fica "(.*)" com o código "(.*)"$/, ficaComCodigo);
	});

	cenario("Processador esgota as tentativas", ({ given, when, and, then }) => {
		given("que estou autenticada como Maria", autenticada);
		when(/^registro o vídeo "(.*)" e envio o arquivo ao S3 com o formulário recebido$/, registrarEEnviar);
		and("a mensagem do vídeo vai para a DLQ do processamento", async () => {
			await esperarStatus("NA_FILA");
			// O que o redrive do SQS faz depois da 3ª entrega sem sucesso: a mesma mensagem do S3 na DLQ.
			const evento = exemplo("s3-object-created.json");
			evento.Records[0].s3.bucket.name = recursos.bucket;
			evento.Records[0].s3.object.key = chaveUpload;
			await criarClienteAws(SQSClient).send(
				new SendMessageCommand({ QueueUrl: recursos.filas.processamentoDlq, MessageBody: JSON.stringify(evento) }),
			);
		});
		then(/^o vídeo fica "(.*)" com o código "(.*)"$/, ficaComCodigo);
		and("a notificação recebe o VideoFalhou com o meu e-mail", async () => {
			const limite = Date.now() + 20_000;
			let recebido: any;
			while (!recebido && Date.now() < limite) {
				const mensagem = await receberUma(recursos.filas.notificacao, limite - Date.now());
				const evento = mensagem && JSON.parse(mensagem.Body!);
				if (evento?.payload?.videoId === videoId && evento.payload.codigo === "ESGOTOU_TENTATIVAS") recebido = evento;
			}
			expect(validarEnvelope(recebido).erros).toEqual([]);
			expect(recebido).toMatchObject({
				tipo: "VideoFalhou",
				origem: "video",
				payload: { email: MARIA.email, nome: MARIA.nome, nomeArquivo: "pesado.mp4" },
			});
		});
	});
});
