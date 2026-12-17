import { Logger } from "@nestjs/common";
import Redis from "ioredis";
import type { CacheListagem } from "../application/portas";
import type { PaginaVideos } from "../application/representacao";

export const TTL_CACHE_SEGUNDOS = 30;
const INTERVALO_AVISO_MS = 60_000;

/**
 * Cliente que falha na hora com o Redis fora do ar (sem fila offline), em vez de segurar a requisição,
 * e continua tentando reconectar em segundo plano.
 */
export function criarClienteRedis(url = process.env.REDIS_URL ?? "redis://localhost:6379"): Redis {
	return new Redis(url, {
		enableOfflineQueue: false,
		maxRetriesPerRequest: 1,
		connectTimeout: 2_000,
		retryStrategy: (tentativa) => Math.min(tentativa * 200, 5_000),
	});
}

/**
 * Cache da listagem em `fiapx:videos:<usuarioId>:<pagina>:<tamanho>` (TTL 30 s). Nenhum método lança:
 * com o Redis fora do ar a listagem vai ao banco, e o aviso `cache indisponível` sai no máximo uma vez por minuto.
 */
export class CacheListagemRedis implements CacheListagem {
	private readonly logger = new Logger(CacheListagemRedis.name);
	private ultimoAviso = Number.NEGATIVE_INFINITY;

	constructor(
		private readonly redis: Redis,
		private readonly agora: () => number = Date.now,
	) {
		redis.on("error", (erro: Error) => this.avisar(erro));
	}

	async obter(usuarioId: string, pagina: number, tamanho: number): Promise<PaginaVideos | null> {
		try {
			const valor = await this.redis.get(chave(usuarioId, pagina, tamanho));
			return valor ? (JSON.parse(valor) as PaginaVideos) : null;
		} catch (erro) {
			this.avisar(erro);
			return null;
		}
	}

	async guardar(usuarioId: string, pagina: number, tamanho: number, valor: PaginaVideos): Promise<void> {
		try {
			await this.redis.set(chave(usuarioId, pagina, tamanho), JSON.stringify(valor), "EX", TTL_CACHE_SEGUNDOS);
		} catch (erro) {
			this.avisar(erro);
		}
	}

	/** Apaga todas as páginas do usuário com SCAN (nunca KEYS, que trava o Redis). */
	async invalidar(usuarioId: string): Promise<void> {
		try {
			let cursor = "0";
			do {
				const [proximo, chaves] = await this.redis.scan(cursor, "MATCH", `fiapx:videos:${usuarioId}:*`, "COUNT", 100);
				if (chaves.length > 0) await this.redis.unlink(...chaves);
				cursor = proximo;
			} while (cursor !== "0");
		} catch (erro) {
			this.avisar(erro);
		}
	}

	encerrar(): void {
		this.redis.disconnect();
	}

	private avisar(erro: unknown): void {
		const agora = this.agora();
		if (agora - this.ultimoAviso < INTERVALO_AVISO_MS) return;
		this.ultimoAviso = agora;
		this.logger.warn(`cache indisponível: ${(erro as Error).message}`);
	}
}

const chave = (usuarioId: string, pagina: number, tamanho: number): string => `fiapx:videos:${usuarioId}:${pagina}:${tamanho}`;
