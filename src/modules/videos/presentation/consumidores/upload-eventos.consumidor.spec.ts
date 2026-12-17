import { Logger } from "@nestjs/common";
import { criarConsumidores, exemplo, USUARIO_EXEMPLO, VIDEO_EXEMPLO } from "../../../../../test/helpers/consumidores-em-memoria";
import { StatusVideo } from "../../domain/status-video";

const CHAVE = `uploads/${USUARIO_EXEMPLO}/${VIDEO_EXEMPLO}.mp4`;

describe("UploadEventosConsumidor", () => {
	let aviso: jest.SpyInstance;
	let erro: jest.SpyInstance;

	beforeEach(() => {
		aviso = jest.spyOn(Logger.prototype, "warn").mockImplementation();
		erro = jest.spyOn(Logger.prototype, "error").mockImplementation();
	});

	afterEach(() => jest.restoreAllMocks());

	it("evento do exemplo para vídeo AGUARDANDO_UPLOAD → NA_FILA e cache invalidado", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.AGUARDANDO_UPLOAD);

		await c.uploads.tratar(exemplo("s3-object-created.json"));

		expect(c.status()).toBe(StatusVideo.NA_FILA);
		expect(c.cache.invalidacoes).toEqual([USUARIO_EXEMPLO]);
		expect(c.repositorio.eventosProcessados).toEqual(new Set([`s3:${CHAVE}:9b2cf535f27731c974343645a3985328`]));
	});

	it("chave codificada (%2F, +) chega ao mesmo vídeo", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.AGUARDANDO_UPLOAD);

		await c.uploads.tratar(exemplo("s3-object-created.encoded.json"));

		expect(c.status()).toBe(StatusVideo.NA_FILA);
	});

	it("o mesmo evento repetido → um só registro e nenhum efeito na segunda vez", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.AGUARDANDO_UPLOAD);
		const evento = exemplo("s3-object-created.json");

		await c.uploads.tratar(evento);
		await c.uploads.tratar(evento);

		expect(c.repositorio.eventosProcessados.size).toBe(1);
		expect(c.cache.invalidacoes).toHaveLength(1);
	});

	it("upload depois do VideoProcessado continua CONCLUIDO", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.CONCLUIDO);

		await c.uploads.tratar(exemplo("s3-object-created.json"));

		expect(c.status()).toBe(StatusVideo.CONCLUIDO);
		expect(c.armazenamento.apagados).toEqual([]);
	});

	it("s3:TestEvent → resolve sem efeito (a mensagem é apagada)", async () => {
		const c = criarConsumidores();

		await expect(c.uploads.tratar(exemplo("s3-test-event.json"))).resolves.toBeUndefined();

		expect(c.repositorio.eventosProcessados.size).toBe(0);
	});

	it("vídeo EXPIRADO → o objeto é apagado e o status não muda", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.EXPIRADO);

		await c.uploads.tratar(exemplo("s3-object-created.json"));

		expect(c.status()).toBe(StatusVideo.EXPIRADO);
		expect(c.armazenamento.apagados).toEqual([CHAVE]);
		expect(c.cache.invalidacoes).toEqual([]);
	});

	it("vídeo inexistente → apaga o objeto (upload sem registro)", async () => {
		const c = criarConsumidores();

		await c.uploads.tratar(exemplo("s3-object-created.json"));

		expect(c.armazenamento.apagados).toEqual([CHAVE]);
	});

	it("chave fora do padrão → resolve e loga 'chave de upload inválida'", async () => {
		const c = criarConsumidores();
		const evento = exemplo("s3-object-created.json");
		evento.Records[0].s3.object.key = "uploads/abc/def.mp4";

		await expect(c.uploads.tratar(evento)).resolves.toBeUndefined();

		expect(aviso).toHaveBeenCalledWith(expect.anything(), "chave de upload inválida");
		expect(c.armazenamento.apagados).toEqual([]);
	});

	it("vários records: o inválido é pulado e os outros são aplicados", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.AGUARDANDO_UPLOAD);
		const evento = exemplo("s3-object-created.json");
		const invalido = structuredClone(evento.Records[0]);
		invalido.s3.object.key = "outra/coisa.txt";
		evento.Records.unshift(invalido);

		await c.uploads.tratar(evento);

		expect(c.status()).toBe(StatusVideo.NA_FILA);
	});

	it("JSON fora do formato do S3 → resolve e loga o erro", async () => {
		const c = criarConsumidores();

		await expect(c.uploads.tratar({ Records: [] })).resolves.toBeUndefined();

		expect(erro).toHaveBeenCalledWith(expect.objectContaining({ evento: "s3.evento_invalido" }));
	});

	it("sem eTag usa o sequencer na chave de idempotência", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.AGUARDANDO_UPLOAD);
		const evento = exemplo("s3-object-created.json");
		delete evento.Records[0].s3.object.eTag;

		await c.uploads.tratar(evento);

		expect([...c.repositorio.eventosProcessados]).toEqual([`s3:${CHAVE}:0065A1B2C3D4E5F601`]);
	});

	it("erro inesperado (banco fora) sobe: a mensagem volta para a fila", async () => {
		const c = criarConsumidores();
		jest.spyOn(c.repositorio, "aplicarEvento").mockRejectedValueOnce(new Error("banco fora"));

		await expect(c.uploads.tratar(exemplo("s3-object-created.json"))).rejects.toThrow("banco fora");
	});
});
