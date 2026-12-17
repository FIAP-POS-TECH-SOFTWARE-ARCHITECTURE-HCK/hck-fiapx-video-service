import {
	DeleteObjectCommand,
	DeleteObjectsCommand,
	GetObjectCommand,
	HeadObjectCommand,
	ListObjectsV2Command,
	type S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ArmazenamentoVideos, LinkDownload, PedidoUpload, UploadPreAssinado } from "../application/portas";

export const VALIDADE_UPLOAD_SEGUNDOS = 900;
export const VALIDADE_DOWNLOAD_SEGUNDOS = 300;

/** RFC 5987: além do encodeURIComponent, escapa ' ( ) * para o `filename*`. */
const codificarRfc5987 = (valor: string): string =>
	encodeURIComponent(valor).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * `attachment` com o nome original sem a extensão + `-frames.zip`. O `filename` simples leva só ASCII seguro
 * (sem aspas nem barras); o nome com acento vai no `filename*=UTF-8''...`.
 */
export function contentDispositionZip(nomeArquivo: string): string {
	const ponto = nomeArquivo.lastIndexOf(".");
	const base = `${ponto > 0 ? nomeArquivo.slice(0, ponto) : nomeArquivo}-frames.zip`;
	const ascii = base
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^\w.\- ]/g, "_");
	return `attachment; filename="${ascii}"; filename*=UTF-8''${codificarRfc5987(base)}`;
}

const naoEncontrado = (erro: unknown): boolean => {
	const e = erro as { name?: string; $metadata?: { httpStatusCode?: number } };
	return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
};

/** Bucket de vídeos (S3_BUCKET_VIDEOS): POST pré-assinado de upload, GET pré-assinado do zip e limpeza. */
export class ArmazenamentoS3 implements ArmazenamentoVideos {
	private readonly bucket: string;

	constructor(
		private readonly s3: S3Client,
		bucket: string | undefined,
	) {
		if (!bucket) throw new Error("S3_BUCKET_VIDEOS não definido");
		this.bucket = bucket;
	}

	/**
	 * `key`, `Content-Type` e cada `x-amz-meta-*` entram na policy como igualdade exata: trocar qualquer um no formulário
	 * (por exemplo o e-mail que recebe a notificação) faz o S3 recusar com 403. O tamanho fica limitado por `content-length-range`.
	 */
	async criarUpload(pedido: PedidoUpload): Promise<UploadPreAssinado> {
		const metadata = Object.fromEntries(Object.entries(pedido.metadata).map(([nome, valor]) => [`x-amz-meta-${nome}`, valor]));
		const { url, fields } = await createPresignedPost(this.s3, {
			Bucket: this.bucket,
			Key: pedido.chave,
			Conditions: [["content-length-range", 1, pedido.tamanhoMaximo]],
			Fields: { "Content-Type": pedido.contentType, ...metadata },
			Expires: VALIDADE_UPLOAD_SEGUNDOS,
		});
		return { url, campos: fields };
	}

	async gerarDownload(chave: string, nomeArquivo: string, agora = new Date()): Promise<LinkDownload> {
		const url = await getSignedUrl(
			this.s3,
			new GetObjectCommand({ Bucket: this.bucket, Key: chave, ResponseContentDisposition: contentDispositionZip(nomeArquivo) }),
			{ expiresIn: VALIDADE_DOWNLOAD_SEGUNDOS },
		);
		return { url, expiraEm: new Date(agora.getTime() + VALIDADE_DOWNLOAD_SEGUNDOS * 1000).toISOString() };
	}

	async existe(chave: string): Promise<boolean> {
		try {
			await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: chave }));
			return true;
		} catch (erro) {
			if (naoEncontrado(erro)) return false;
			throw erro;
		}
	}

	async apagar(chave: string): Promise<void> {
		await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: chave }));
	}

	async apagarPrefixo(prefixo: string): Promise<void> {
		let continuacao: string | undefined;
		do {
			const pagina = await this.s3.send(
				new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefixo, ContinuationToken: continuacao }),
			);
			const objetos = (pagina.Contents ?? []).map(({ Key }) => ({ Key }));
			if (objetos.length > 0) {
				await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: objetos, Quiet: true } }));
			}
			continuacao = pagina.IsTruncated ? pagina.NextContinuationToken : undefined;
		} while (continuacao);
	}
}
