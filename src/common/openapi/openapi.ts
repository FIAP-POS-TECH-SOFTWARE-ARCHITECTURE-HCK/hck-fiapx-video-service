import type { INestApplication } from "@nestjs/common";
import { ApiProperty, DocumentBuilder, SwaggerModule, type OpenAPIObject } from "@nestjs/swagger";
import type { CorpoErro } from "../errors/filtro-erros";

export const CAMINHO_DOCS = "api/videos/docs";

/** Formato de erro comum, documentado nas respostas de erro de cada rota. */
export class ErroResposta implements CorpoErro {
	@ApiProperty({ example: 404 })
	statusCode!: number;

	@ApiProperty({ example: "VIDEO_NAO_ENCONTRADO" })
	codigo!: string;

	@ApiProperty({ example: "Vídeo não encontrado" })
	mensagem!: string;

	@ApiProperty({ example: "5f0c9a52-3b1e-4c5d-9d7a-2f1e8b6c4a10" })
	correlacaoId!: string;
}

/** Documento OpenAPI gerado dos controllers e decorators (também exportado em docs/openapi.json). */
export function criarDocumentoOpenApi(app: INestApplication): OpenAPIObject {
	const config = new DocumentBuilder()
		.setTitle("FIAP X — video-service")
		.setDescription(
			"Registro dos vídeos, status, link do zip e exclusão. O arquivo não passa pela API: `POST /api/videos` devolve um POST " +
				"pré-assinado e o cliente envia o vídeo direto ao S3 (multipart com todos os `upload.campos` e, por último, `file`).",
		)
		.setVersion("1")
		.addBearerAuth({ type: "http", scheme: "bearer", bearerFormat: "JWT", description: "accessToken de POST /api/auth/login" })
		.build();
	return SwaggerModule.createDocument(app, config);
}

/** Swagger UI em /api/videos/docs (JSON em /api/videos/docs/json), só com SWAGGER_HABILITADO=true: local e homolog. */
export function configurarSwagger(app: INestApplication, habilitado = process.env.SWAGGER_HABILITADO === "true"): void {
	if (!habilitado) return;
	SwaggerModule.setup(CAMINHO_DOCS, app, () => criarDocumentoOpenApi(app), { jsonDocumentUrl: `${CAMINHO_DOCS}/json` });
}
