import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { LinkDownload, UploadPreAssinado } from "../../application/portas";
import type { VideoRegistrado } from "../../application/registrar-video.use-case";
import type { PaginaVideos, VideoDetalhe, VideoResumo } from "../../application/representacao";
import { StatusVideo } from "../../domain/status-video";

// Classes só para a documentação OpenAPI. Cada uma implementa o tipo que a rota devolve, então um campo
// removido ou renomeado no tipo quebra a compilação aqui.

export class UploadPreAssinadoResposta implements UploadPreAssinado {
	@ApiProperty({ example: "https://hck-fiapx-videos-homolog-123456789012.s3.us-east-1.amazonaws.com/" })
	url!: string;

	@ApiProperty({
		type: "object",
		description: "Campos do formulário, enviados antes do arquivo (campo `file`), sem alteração",
		additionalProperties: { type: "string" },
		example: { key: "uploads/<usuarioId>/<videoId>.mp4", "Content-Type": "video/mp4", Policy: "...", "X-Amz-Signature": "..." },
	})
	campos!: Record<string, string>;
}

export class VideoRegistradoResposta implements VideoRegistrado {
	@ApiProperty({ format: "uuid" })
	videoId!: string;

	@ApiProperty({ enumName: "StatusVideo", enum: StatusVideo, example: "AGUARDANDO_UPLOAD" })
	status!: StatusVideo;

	@ApiProperty({ type: UploadPreAssinadoResposta, description: "POST pré-assinado do S3, válido por 15 minutos" })
	upload!: UploadPreAssinadoResposta;
}

export class ErroVideoResposta {
	@ApiProperty({ example: "FORMATO_INVALIDO" })
	codigo!: string;

	@ApiProperty({ example: "O arquivo não contém um stream de vídeo" })
	motivo!: string;
}

export class VideoResumoResposta implements VideoResumo {
	@ApiProperty({ format: "uuid" })
	id!: string;

	@ApiProperty({ example: "aula-01.mp4" })
	nomeArquivo!: string;

	@ApiProperty({ enumName: "StatusVideo", enum: StatusVideo })
	status!: StatusVideo;

	@ApiProperty({ example: 10485760 })
	tamanhoBytes!: number;

	@ApiProperty({ type: Number, nullable: true, example: 600 })
	quantidadeFrames!: number | null;

	@ApiProperty({ format: "date-time" })
	criadoEm!: string;

	@ApiProperty({ format: "date-time" })
	atualizadoEm!: string;

	@ApiPropertyOptional({ type: ErroVideoResposta, nullable: true, description: "Preenchido quando o status é FALHOU" })
	erro!: ErroVideoResposta | null;
}

export class VideoDetalheResposta extends VideoResumoResposta implements VideoDetalhe {
	@ApiProperty({ type: Number, nullable: true, example: 42000 })
	duracaoProcessamentoMs!: number | null;

	@ApiProperty({ example: 1, description: "Entregas da mensagem ao processor" })
	tentativas!: number;
}

export class PaginaVideosResposta implements PaginaVideos {
	@ApiProperty({ type: [VideoResumoResposta] })
	itens!: VideoResumoResposta[];

	@ApiProperty({ example: 1 })
	pagina!: number;

	@ApiProperty({ example: 20 })
	tamanho!: number;

	@ApiProperty({ example: 3 })
	total!: number;
}

export class LinkDownloadResposta implements LinkDownload {
	@ApiProperty({ description: "GET pré-assinado do zip, válido por 5 minutos" })
	url!: string;

	@ApiProperty({ format: "date-time" })
	expiraEm!: string;
}
