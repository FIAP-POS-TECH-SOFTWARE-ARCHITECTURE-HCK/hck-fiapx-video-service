import type { EnvelopeEvento } from "../../src/modules/mensageria/envelope";
import type {
	Aplicacao,
	ArmazenamentoVideos,
	ResultadoEvento,
	CacheListagem,
	LinkDownload,
	PedidoUpload,
	UploadPreAssinado,
	VideosRepositorio,
} from "../../src/modules/videos/application/portas";
import type { PaginaVideos } from "../../src/modules/videos/application/representacao";
import { StatusVideo } from "../../src/modules/videos/domain/status-video";
import { Video } from "../../src/modules/videos/domain/video";

/** Repositório em memória com as mesmas regras do Prisma (filtro por dono, ordem por criadoEm desc, exclusão condicional). */
export class VideosEmMemoriaRepositorio implements VideosRepositorio {
	readonly linhas = new Map<string, Video>();
	readonly eventosProcessados = new Set<string>();
	readonly outbox: EnvelopeEvento[] = [];

	async criar(video: Video): Promise<void> {
		this.linhas.set(video.id, Video.restaurar(video.paraDados()));
	}

	async buscar(usuarioId: string, id: string): Promise<Video | null> {
		const video = this.linhas.get(id);
		return video && video.usuarioId === usuarioId ? Video.restaurar(video.paraDados()) : null;
	}

	async listar(usuarioId: string, pagina: number, tamanho: number): Promise<{ itens: Video[]; total: number }> {
		const doUsuario = [...this.linhas.values()]
			.filter((v) => v.usuarioId === usuarioId)
			.sort((a, b) => b.paraDados().criadoEm.getTime() - a.paraDados().criadoEm.getTime());
		const itens = doUsuario.slice((pagina - 1) * tamanho, pagina * tamanho).map((v) => Video.restaurar(v.paraDados()));
		return { itens, total: doUsuario.length };
	}

	async excluir(usuarioId: string, id: string): Promise<boolean> {
		const video = this.linhas.get(id);
		if (!video || video.usuarioId !== usuarioId || video.status === StatusVideo.PROCESSANDO) return false;
		return this.linhas.delete(id);
	}

	async aplicarEvento(
		chaveEvento: string,
		alvo: { usuarioId: string; videoId: string },
		aplicar: (video: Video) => Aplicacao,
	): Promise<ResultadoEvento> {
		if (this.eventosProcessados.has(chaveEvento)) return { situacao: "DUPLICADO" };
		this.eventosProcessados.add(chaveEvento);
		const atual = this.linhas.get(alvo.videoId);
		if (!atual || atual.usuarioId !== alvo.usuarioId) return { situacao: "INEXISTENTE" };
		const video = Video.restaurar(atual.paraDados());
		const de = video.status;
		const { resultado, publicar } = aplicar(video);
		if (resultado === "MUDOU") this.linhas.set(video.id, Video.restaurar(video.paraDados()));
		if (publicar) this.outbox.push(publicar);
		return { situacao: "APLICADO", resultado, de, video };
	}

	async excluirDoUsuario(usuarioId: string, chaveEvento: string): Promise<boolean> {
		if (this.eventosProcessados.has(chaveEvento)) return false;
		this.eventosProcessados.add(chaveEvento);
		for (const [id, video] of this.linhas) if (video.usuarioId === usuarioId) this.linhas.delete(id);
		return true;
	}

	/** Simula outra réplica segurando a trava de expiração. */
	travaOcupada = false;

	async expirarPendentes(limite: Date): Promise<{ id: string; usuarioId: string }[] | null> {
		if (this.travaOcupada) return null;
		const expirados: { id: string; usuarioId: string }[] = [];
		for (const video of this.linhas.values()) {
			const d = video.paraDados();
			if (d.status === StatusVideo.AGUARDANDO_UPLOAD && d.criadoEm < limite) {
				this.linhas.set(d.id, Video.restaurar({ ...d, status: StatusVideo.EXPIRADO, atualizadoEm: new Date() }));
				expirados.push({ id: d.id, usuarioId: d.usuarioId });
			}
		}
		return expirados;
	}

	async executarComTrava(_chave: number, fn: () => Promise<void>): Promise<boolean> {
		if (this.travaOcupada) return false;
		await fn();
		return true;
	}

	async contarPorStatus(): Promise<Partial<Record<StatusVideo, number>>> {
		const contagem: Partial<Record<StatusVideo, number>> = {};
		for (const video of this.linhas.values()) contagem[video.status] = (contagem[video.status] ?? 0) + 1;
		return contagem;
	}

	/** Atalho de teste: grava o vídeo num status qualquer, com os campos dados. */
	colocar(video: Video, ajustes: Partial<ReturnType<Video["paraDados"]>> = {}): Video {
		const final = Video.restaurar({ ...video.paraDados(), ...ajustes });
		this.linhas.set(final.id, final);
		return final;
	}
}

/** Bucket falso: guarda as chaves "enviadas" e registra o que foi pedido. */
export class ArmazenamentoFalso implements ArmazenamentoVideos {
	readonly objetos = new Set<string>();
	readonly uploads: PedidoUpload[] = [];
	readonly apagados: string[] = [];
	readonly prefixosApagados: string[] = [];

	async criarUpload(pedido: PedidoUpload): Promise<UploadPreAssinado> {
		this.uploads.push(pedido);
		const campos: Record<string, string> = { key: pedido.chave, "Content-Type": pedido.contentType };
		for (const [nome, valor] of Object.entries(pedido.metadata)) campos[`x-amz-meta-${nome}`] = valor;
		return { url: "http://s3.local/bucket", campos };
	}

	async gerarDownload(chave: string, nomeArquivo: string): Promise<LinkDownload> {
		return { url: `http://s3.local/bucket/${chave}?nome=${encodeURIComponent(nomeArquivo)}`, expiraEm: new Date().toISOString() };
	}

	async existe(chave: string): Promise<boolean> {
		return this.objetos.has(chave);
	}

	async apagar(chave: string): Promise<void> {
		this.apagados.push(chave);
		this.objetos.delete(chave);
	}

	async apagarPrefixo(prefixo: string): Promise<void> {
		this.prefixosApagados.push(prefixo);
		for (const chave of [...this.objetos]) if (chave.startsWith(prefixo)) this.objetos.delete(chave);
	}
}

/** Cache em memória com o mesmo formato de chave do Redis. */
export class CacheEmMemoria implements CacheListagem {
	readonly valores = new Map<string, PaginaVideos>();
	readonly invalidacoes: string[] = [];

	async obter(usuarioId: string, pagina: number, tamanho: number): Promise<PaginaVideos | null> {
		const valor = this.valores.get(`fiapx:videos:${usuarioId}:${pagina}:${tamanho}`);
		return valor ? structuredClone(valor) : null;
	}

	async guardar(usuarioId: string, pagina: number, tamanho: number, valor: PaginaVideos): Promise<void> {
		this.valores.set(`fiapx:videos:${usuarioId}:${pagina}:${tamanho}`, structuredClone(valor));
	}

	async invalidar(usuarioId: string): Promise<void> {
		this.invalidacoes.push(usuarioId);
		for (const chave of [...this.valores.keys()]) if (chave.startsWith(`fiapx:videos:${usuarioId}:`)) this.valores.delete(chave);
	}
}
