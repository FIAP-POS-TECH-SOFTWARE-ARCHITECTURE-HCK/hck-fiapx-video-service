import type { EnvelopeEvento } from "../../mensageria/envelope";
import type { StatusVideo } from "../domain/status-video";
import type { ResultadoTransicao, Video } from "../domain/video";
import type { PaginaVideos } from "./representacao";

export const VIDEOS_REPOSITORIO = Symbol("VideosRepositorio");
export const ARMAZENAMENTO_VIDEOS = Symbol("ArmazenamentoVideos");
export const CACHE_LISTAGEM = Symbol("CacheListagem");

/** O que fazer com o vídeo carregado: a transição aplicada e, se for o caso, o evento a gravar no outbox. */
export type Aplicacao = { resultado: ResultadoTransicao; publicar?: EnvelopeEvento };

export type ResultadoEvento =
	| { situacao: "DUPLICADO" }
	| { situacao: "INEXISTENTE" }
	| { situacao: "APLICADO"; resultado: ResultadoTransicao; de: StatusVideo; video: Video };

/** Toda leitura e exclusão filtra pelo dono (`usuarioId`): vídeo de outro usuário não existe. */
export interface VideosRepositorio {
	criar(video: Video): Promise<void>;
	buscar(usuarioId: string, id: string): Promise<Video | null>;
	listar(usuarioId: string, pagina: number, tamanho: number): Promise<{ itens: Video[]; total: number }>;
	/** Apaga se o vídeo não estiver em PROCESSANDO; devolve se apagou. */
	excluir(usuarioId: string, id: string): Promise<boolean>;
	/**
	 * Numa transação: registra `chaveEvento` em `evento_processado` (já registrada → DUPLICADO, sem efeito), trava a linha
	 * do vídeo, chama `aplicar` e grava a mudança e o evento do outbox. Vídeo inexistente também registra a chave.
	 */
	aplicarEvento(
		chaveEvento: string,
		alvo: { usuarioId: string; videoId: string },
		aplicar: (video: Video) => Aplicacao,
	): Promise<ResultadoEvento>;
	/** Apaga todos os vídeos do usuário e registra `chaveEvento` na mesma transação; false se a chave já foi processada. */
	excluirDoUsuario(usuarioId: string, chaveEvento: string): Promise<boolean>;
	/**
	 * AGUARDANDO_UPLOAD criados antes de `limite` → EXPIRADO, só se conseguir a trava de expiração (uma réplica por vez).
	 * Devolve os vídeos expirados, ou `null` quando outra réplica está com a trava.
	 */
	expirarPendentes(limite: Date): Promise<{ id: string; usuarioId: string }[] | null>;
	contarPorStatus(): Promise<Partial<Record<StatusVideo, number>>>;
	/** Roda `fn` segurando a trava `chave` (advisory lock); devolve false, sem rodar, se outra réplica a tem. */
	executarComTrava(chave: number, fn: () => Promise<void>): Promise<boolean>;
}

export type UploadPreAssinado = { url: string; campos: Record<string, string> };
export type LinkDownload = { url: string; expiraEm: string };

export type PedidoUpload = {
	chave: string;
	tamanhoMaximo: number;
	contentType: string;
	/** Vira `x-amz-meta-<nome>`, com valor fixo na policy do formulário. */
	metadata: Record<string, string>;
};

/** Bucket de vídeos (S3). */
export interface ArmazenamentoVideos {
	criarUpload(pedido: PedidoUpload): Promise<UploadPreAssinado>;
	gerarDownload(chave: string, nomeArquivo: string): Promise<LinkDownload>;
	existe(chave: string): Promise<boolean>;
	apagar(chave: string): Promise<void>;
	apagarPrefixo(prefixo: string): Promise<void>;
}

/** Cache da listagem (Redis). É otimização: com o Redis fora do ar, todo método resolve sem erro. */
export interface CacheListagem {
	obter(usuarioId: string, pagina: number, tamanho: number): Promise<PaginaVideos | null>;
	guardar(usuarioId: string, pagina: number, tamanho: number, valor: PaginaVideos): Promise<void>;
	invalidar(usuarioId: string): Promise<void>;
}
