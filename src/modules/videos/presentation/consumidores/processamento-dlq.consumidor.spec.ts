import { Logger } from "@nestjs/common";
import { criarConsumidores, exemplo, USUARIO_EXEMPLO, VIDEO_EXEMPLO } from "../../../../../test/helpers/consumidores-em-memoria";
import { validarEnvelope } from "../../../mensageria/validador-contratos";
import { MOTIVO_ESGOTOU_TENTATIVAS } from "../../application/tratar-falha-definitiva.use-case";
import { StatusVideo } from "../../domain/status-video";

describe("ProcessamentoDlqConsumidor", () => {
	beforeEach(() => {
		jest.spyOn(Logger.prototype, "warn").mockImplementation();
	});

	afterEach(() => jest.restoreAllMocks());

	it("mensagem da DLQ → FALHOU/ESGOTOU_TENTATIVAS e VideoFalhou válido no outbox, com os dados do e-mail", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.PROCESSANDO, { tentativas: 3 });

		await c.dlq.tratar(exemplo("s3-object-created.json"));

		expect(c.repositorio.linhas.get(VIDEO_EXEMPLO)!.paraDados()).toMatchObject({
			status: StatusVideo.FALHOU,
			erroCodigo: "ESGOTOU_TENTATIVAS",
			erroMotivo: MOTIVO_ESGOTOU_TENTATIVAS,
		});
		expect(c.repositorio.outbox).toHaveLength(1);
		const [evento] = c.repositorio.outbox;
		expect(validarEnvelope(evento)).toEqual({ valido: true, erros: [] });
		expect(evento).toMatchObject({
			tipo: "VideoFalhou",
			origem: "video",
			correlacaoId: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f",
			payload: {
				videoId: VIDEO_EXEMPLO,
				usuarioId: USUARIO_EXEMPLO,
				codigo: "ESGOTOU_TENTATIVAS",
				email: "maria@exemplo.com",
				nome: "Maria Souza",
				nomeArquivo: "férias na praia.mp4",
			},
		});
		expect(c.cache.invalidacoes).toEqual([USUARIO_EXEMPLO]);
	});

	it("a mesma mensagem duas vezes publica um VideoFalhou só", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.NA_FILA);
		const mensagem = exemplo("s3-object-created.json");

		await c.dlq.tratar(mensagem);
		await c.dlq.tratar(mensagem);

		expect(c.repositorio.outbox).toHaveLength(1);
	});

	it("não colide com a idempotência do evento de upload (o corpo é o mesmo JSON do S3)", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.AGUARDANDO_UPLOAD);
		const mensagem = exemplo("s3-object-created.json");

		await c.uploads.tratar(mensagem);
		await c.dlq.tratar(mensagem);

		expect(c.status()).toBe(StatusVideo.FALHOU);
	});

	it("vídeo que já terminou (CONCLUIDO) não muda e nenhum e-mail sai", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.CONCLUIDO);

		await c.dlq.tratar(exemplo("s3-object-created.json"));

		expect(c.status()).toBe(StatusVideo.CONCLUIDO);
		expect(c.repositorio.outbox).toEqual([]);
	});

	it("vídeo inexistente → resolve sem efeito", async () => {
		const c = criarConsumidores();

		await expect(c.dlq.tratar(exemplo("s3-object-created.json"))).resolves.toBeUndefined();

		expect(c.repositorio.outbox).toEqual([]);
	});

	it("s3:TestEvent que caiu na DLQ → resolve sem efeito", async () => {
		const c = criarConsumidores();

		await expect(c.dlq.tratar(exemplo("s3-test-event.json"))).resolves.toBeUndefined();
	});
});
