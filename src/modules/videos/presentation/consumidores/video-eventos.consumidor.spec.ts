import { Logger } from "@nestjs/common";
import { criarConsumidores, exemplo, USUARIO_EXEMPLO, VIDEO_EXEMPLO } from "../../../../../test/helpers/consumidores-em-memoria";
import { registroMetricas } from "../../../../common/metrics/metricas";
import { falhasVideos, transicoesVideos } from "../../../../common/metrics/metricas-video";
import { StatusVideo } from "../../domain/status-video";

describe("VideoEventosConsumidor", () => {
	beforeEach(() => {
		jest.spyOn(Logger.prototype, "warn").mockImplementation();
		jest.spyOn(Logger.prototype, "log").mockImplementation();
	});

	afterEach(() => jest.restoreAllMocks());

	it("ProcessamentoIniciado em NA_FILA → PROCESSANDO com a tentativa", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.NA_FILA);

		await c.eventos.tratar(exemplo("ProcessamentoIniciado.json"));

		expect(c.status()).toBe(StatusVideo.PROCESSANDO);
		expect(c.repositorio.linhas.get(VIDEO_EXEMPLO)!.paraDados().tentativas).toBe(1);
		expect(c.cache.invalidacoes).toEqual([USUARIO_EXEMPLO]);
	});

	it("VideoProcessado em NA_FILA → CONCLUIDO com zip, frames e duração", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.NA_FILA);
		const evento = exemplo("VideoProcessado.json");

		await c.eventos.tratar(evento);

		expect(c.repositorio.linhas.get(VIDEO_EXEMPLO)!.paraDados()).toMatchObject({
			status: StatusVideo.CONCLUIDO,
			chaveZip: evento.payload.chaveZip,
			tamanhoZipBytes: evento.payload.tamanhoZipBytes,
			quantidadeFrames: evento.payload.quantidadeFrames,
			duracaoProcessamentoMs: evento.payload.duracaoProcessamentoMs,
		});
	});

	it("VideoProcessado antes do ProcessamentoIniciado → CONCLUIDO, e o início que chega depois é ignorado", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.NA_FILA);

		await c.eventos.tratar(exemplo("VideoProcessado.json"));
		await c.eventos.tratar(exemplo("ProcessamentoIniciado.json"));

		expect(c.status()).toBe(StatusVideo.CONCLUIDO);
		expect(c.cache.invalidacoes).toHaveLength(1);
	});

	it("VideoFalhou → FALHOU com código e motivo", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.PROCESSANDO);
		const evento = exemplo("VideoFalhou.json");

		await c.eventos.tratar(evento);

		expect(c.repositorio.linhas.get(VIDEO_EXEMPLO)!.paraDados()).toMatchObject({
			status: StatusVideo.FALHOU,
			erroCodigo: "FORMATO_INVALIDO",
			erroMotivo: evento.payload.motivo,
		});
	});

	it("a transição e a falha entram nas métricas (uma vez, mesmo com reentrega)", async () => {
		transicoesVideos.reset();
		falhasVideos.reset();
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.PROCESSANDO);
		const evento = exemplo("VideoFalhou.json");

		await c.eventos.tratar(evento);
		await c.eventos.tratar(evento);

		const metricas = await registroMetricas.metrics();
		expect(metricas).toContain('fiapx_videos_transicoes_total{de="PROCESSANDO",para="FALHOU"} 1');
		expect(metricas).toContain('fiapx_videos_falhas_total{codigo="FORMATO_INVALIDO"} 1');
	});

	it("mesmo eventoId duas vezes → aplica uma vez só", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.PROCESSANDO, { tentativas: 1 });
		const evento = exemplo("ProcessamentoIniciado.json");
		evento.payload.tentativa = 2;

		await c.eventos.tratar(evento);
		await c.eventos.tratar(evento);

		expect(c.repositorio.linhas.get(VIDEO_EXEMPLO)!.paraDados().tentativas).toBe(2);
	});

	it("VideoProcessado de vídeo inexistente (excluído em NA_FILA) → apaga o zip órfão", async () => {
		const c = criarConsumidores();
		const evento = exemplo("VideoProcessado.json");

		await c.eventos.tratar(evento);

		expect(c.armazenamento.apagados).toEqual([evento.payload.chaveZip]);
	});

	it("VideoProcessado com chaveZip de outro vídeo não apaga nada", async () => {
		const c = criarConsumidores();
		const evento = exemplo("VideoProcessado.json");
		evento.payload.chaveZip = `zips/${USUARIO_EXEMPLO}/00000000-0000-4000-8000-000000000000.zip`;

		await c.eventos.tratar(evento);

		expect(c.armazenamento.apagados).toEqual([]);
	});

	it("VideoFalhou de vídeo inexistente → resolve sem apagar nada", async () => {
		const c = criarConsumidores();

		await expect(c.eventos.tratar(exemplo("VideoFalhou.json"))).resolves.toBeUndefined();

		expect(c.armazenamento.apagados).toEqual([]);
	});

	it("UsuarioExcluido → nenhum vídeo do usuário sobra, o S3 é limpo nos 2 prefixos e o cache invalidado", async () => {
		const c = criarConsumidores();
		c.videoDoExemplo(StatusVideo.CONCLUIDO);
		const evento = exemplo("UsuarioExcluido.json");

		await c.eventos.tratar(evento);
		await c.eventos.tratar(evento);

		expect([...c.repositorio.linhas.values()].filter((v) => v.usuarioId === USUARIO_EXEMPLO)).toEqual([]);
		expect(c.armazenamento.prefixosApagados.slice(0, 2)).toEqual([`uploads/${USUARIO_EXEMPLO}/`, `zips/${USUARIO_EXEMPLO}/`]);
		expect(c.cache.invalidacoes).toContain(USUARIO_EXEMPLO);
		expect(c.repositorio.eventosProcessados.has(evento.eventoId)).toBe(true);
	});

	it.each([
		["sem eventoId", (e: any) => delete e.eventoId],
		["tipo desconhecido", (e: any) => (e.tipo = "VideoSumiu")],
		["videoId que não é UUID", (e: any) => (e.payload.videoId = "abc")],
	])("evento fora do contrato (%s) lança: volta para a fila e acaba na DLQ", async (_caso, estragar) => {
		const c = criarConsumidores();
		const evento = exemplo("VideoProcessado.json");
		estragar(evento);

		await expect(c.eventos.tratar(evento)).rejects.toThrow("Evento fora do contrato");
	});
});
