import { Logger } from "@nestjs/common";
import { EventEmitter } from "node:events";
import type Redis from "ioredis";
import type { PaginaVideos } from "../application/representacao";
import { CacheListagemRedis, criarClienteRedis } from "./cache-listagem.redis";

const PAGINA: PaginaVideos = { itens: [], pagina: 1, tamanho: 20, total: 0 };

/** Redis falso: get/set/scan/unlink em memória, com opção de falhar como conexão recusada. */
function redisFalso() {
	const dados = new Map<string, string>();
	const emissor = new EventEmitter();
	const estado = { fora: false };
	const falhaSeFora = () => {
		if (estado.fora) throw new Error("Stream isn't writeable and enableOfflineQueue options is false");
	};
	const redis = Object.assign(emissor, {
		get: jest.fn(async (k: string) => (falhaSeFora(), dados.get(k) ?? null)),
		set: jest.fn(async (k: string, v: string) => (falhaSeFora(), dados.set(k, v), "OK")),
		// SCAN em duas voltas (cursor "1" e depois "0") para exercitar o laço.
		scan: jest.fn(async (cursor: string, _m: string, padrao: string) => {
			falhaSeFora();
			const prefixo = padrao.replace(/\*$/, "");
			const chaves = [...dados.keys()].filter((k) => k.startsWith(prefixo));
			return cursor === "0" ? ["1", chaves.slice(0, 1)] : ["0", chaves];
		}),
		unlink: jest.fn(async (...chaves: string[]) => (falhaSeFora(), chaves.filter((k) => dados.delete(k)).length)),
		disconnect: jest.fn(),
	});
	return { redis: redis as unknown as Redis & typeof redis, dados, estado };
}

describe("CacheListagemRedis", () => {
	let aviso: jest.SpyInstance;

	beforeEach(() => {
		aviso = jest.spyOn(Logger.prototype, "warn").mockImplementation();
	});

	afterEach(() => aviso.mockRestore());

	it("guarda com TTL de 30 s na chave fiapx:videos:<usuario>:<pagina>:<tamanho> e lê de volta", async () => {
		const { redis } = redisFalso();
		const cache = new CacheListagemRedis(redis);

		await cache.guardar("u1", 2, 10, PAGINA);

		expect(redis.set).toHaveBeenCalledWith("fiapx:videos:u1:2:10", JSON.stringify(PAGINA), "EX", 30);
		await expect(cache.obter("u1", 2, 10)).resolves.toEqual(PAGINA);
		await expect(cache.obter("u1", 1, 10)).resolves.toBeNull();
	});

	it("invalidar remove todas as páginas do usuário e nenhuma de outro", async () => {
		const { redis, dados } = redisFalso();
		const cache = new CacheListagemRedis(redis);
		for (const chave of ["fiapx:videos:u1:1:20", "fiapx:videos:u1:2:20", "fiapx:videos:u1:1:5", "fiapx:videos:u10:1:20"]) {
			dados.set(chave, "{}");
		}

		await cache.invalidar("u1");

		expect([...dados.keys()]).toEqual(["fiapx:videos:u10:1:20"]);
		expect(redis.scan).toHaveBeenCalledWith("0", "MATCH", "fiapx:videos:u1:*", "COUNT", 100);
	});

	it("com o Redis fora do ar nenhum método lança, e o aviso sai uma vez por minuto", async () => {
		const { redis, estado } = redisFalso();
		let agora = 0;
		const cache = new CacheListagemRedis(redis, () => agora);
		estado.fora = true;

		await expect(cache.obter("u1", 1, 20)).resolves.toBeNull();
		await expect(cache.guardar("u1", 1, 20, PAGINA)).resolves.toBeUndefined();
		await expect(cache.invalidar("u1")).resolves.toBeUndefined();
		redis.emit("error", new Error("ECONNREFUSED"));
		expect(aviso).toHaveBeenCalledTimes(1);
		expect(aviso.mock.calls[0][0]).toMatch(/^cache indisponível/);

		agora = 60_000;
		await cache.obter("u1", 1, 20);
		expect(aviso).toHaveBeenCalledTimes(2);
	});

	it("encerrar desconecta o cliente", () => {
		const { redis } = redisFalso();

		new CacheListagemRedis(redis).encerrar();

		expect(redis.disconnect).toHaveBeenCalled();
	});

	it("o cliente real falha na hora sem Redis (sem fila offline) e não tenta de novo na mesma chamada", () => {
		const cliente = criarClienteRedis("redis://127.0.0.1:1");
		cliente.on("error", () => undefined);

		expect(cliente.options).toMatchObject({ enableOfflineQueue: false, maxRetriesPerRequest: 1 });
		expect(cliente.options.retryStrategy!(100)).toBe(5_000);
		cliente.disconnect();
	});
});
