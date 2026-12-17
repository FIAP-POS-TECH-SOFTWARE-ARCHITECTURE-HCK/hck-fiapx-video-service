import type { Video } from "../domain/video";
import type { PaginaVideos } from "./representacao";

export const VIDEOS_REPOSITORIO = Symbol("VideosRepositorio");
export const ARMAZENAMENTO_VIDEOS = Symbol("ArmazenamentoVideos");
export const CACHE_LISTAGEM = Symbol("CacheListagem");

/** Toda leitura e exclusão feita pela API filtra pelo dono (`usuarioId`): vídeo de outro usuário não existe. */
export interface VideosRepositorio {
	criar(video: Video): Promise<void>;
	buscar(usuarioId: string, id: string): Promise<Video | null>;
	listar(usuarioId: string, pagina: number, tamanho: number): Promise<{ itens: Video[]; total: number }>;
	/** Apaga se o vídeo não estiver em PROCESSANDO; devolve se apagou. */
	excluir(usuarioId: string, id: string): Promise<boolean>;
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
