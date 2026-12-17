import { Logger } from "@nestjs/common";
import type { StartedRedisContainer } from "@testcontainers/redis";
import { once } from "node:events";
import type { PaginaVideos } from "../../src/modules/videos/application/representacao";
import { ListarVideosUseCase } from "../../src/modules/videos/application/listar-videos.use-case";
import { StatusVideo } from "../../src/modules/videos/domain/status-video";
import { Video } from "../../src/modules/videos/domain/video";
import { CacheListagemRedis, criarClienteRedis } from "../../src/modules/videos/infrastructure/cache-listagem.redis";
import { iniciarRedis } from "../helpers/redis";
import { JOAO, MARIA } from "../helpers/tokens";
import { VideosEmMemoriaRepositorio } from "../helpers/videos-em-memoria";

const PAGINA: PaginaVideos = { itens: [], pagina: 1, tamanho: 20, total: 0 };

describe("Cache da listagem no Redis", () => {
	let redis: StartedRedisContainer;
	const caches: CacheListagemRedis[] = [];

	/** Cliente já conectado: sem fila offline, comando enviado antes do "ready" falha (e cai no banco). */
	async function cacheConectado(): Promise<CacheListagemRedis> {
		const cliente = criarClienteRedis(process.env.REDIS_URL);
		await once(cliente, "ready");
		const cache = new CacheListagemRedis(cliente);
		caches.push(cache);
		return cache;
	}

	beforeAll(async () => {
		redis = await iniciarRedis();
	});

	afterAll(async () => {
		caches.forEach((c) => c.encerrar());
		await redis?.stop().catch(() => undefined);
	});

	it("guarda com TTL de 30 s e invalida só as páginas do usuário", async () => {
		const cache = await cacheConectado();
		await cache.guardar(MARIA.id, 1, 20, PAGINA);
		await cache.guardar(MARIA.id, 2, 20, PAGINA);
		await cache.guardar(JOAO.id, 1, 20, PAGINA);

		const ttl = await redis.executeCliCmd("TTL", [`fiapx:videos:${MARIA.id}:1:20`]);
		expect(Number(ttl.trim())).toBeGreaterThan(25);

		await cache.invalidar(MARIA.id);

		await expect(cache.obter(MARIA.id, 1, 20)).resolves.toBeNull();
		await expect(cache.obter(MARIA.id, 2, 20)).resolves.toBeNull();
		await expect(cache.obter(JOAO.id, 1, 20)).resolves.toEqual(PAGINA);
	});

	it("com o Redis parado a listagem responde do banco, sem erro e sem esperar", async () => {
		const aviso = jest.spyOn(Logger.prototype, "warn").mockImplementation();
		const cache = await cacheConectado();
		const repositorio = new VideosEmMemoriaRepositorio();
		const video = Video.criar({
			usuario: MARIA,
			nomeArquivo: "a.mp4",
			extensao: "mp4",
			contentType: "video/mp4",
			tamanhoBytes: 1,
			correlacaoId: "c",
		});
		repositorio.colocar(video, { status: StatusVideo.NA_FILA });
		const listar = new ListarVideosUseCase(repositorio, cache);

		await redis.stop();
		const inicio = Date.now();
		const resposta = await listar.executar(MARIA.id, 1, 20);

		expect(resposta.itens.map((v) => v.id)).toEqual([video.id]);
		expect(Date.now() - inicio).toBeLessThan(3_000);
		expect(aviso.mock.calls.some(([mensagem]) => String(mensagem).startsWith("cache indisponível"))).toBe(true);
		aviso.mockRestore();
	});
});
