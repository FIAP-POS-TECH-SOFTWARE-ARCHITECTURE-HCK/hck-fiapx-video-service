import { S3Client } from "@aws-sdk/client-s3";
import { Inject, Module, OnModuleDestroy } from "@nestjs/common";
import { CHAVE_VERIFICACAO_JWT, CONFIG_JWT, criarChaveRemota, JwtGuard, lerConfigJwt } from "../../common/auth/jwt.guard";
import { criarClienteAws } from "../../common/aws/criar-cliente-aws";
import { AplicarEventoProcessamentoUseCase } from "./application/aplicar-evento-processamento.use-case";
import { AplicarEventoUploadUseCase } from "./application/aplicar-evento-upload.use-case";
import { CONFIG_VIDEOS, lerConfigVideos } from "./application/config-videos";
import { ConsultarVideoUseCase } from "./application/consultar-video.use-case";
import { ExcluirDadosUsuarioUseCase } from "./application/excluir-dados-usuario.use-case";
import { ExcluirVideoUseCase } from "./application/excluir-video.use-case";
import { ExpirarUploadsPendentesUseCase } from "./application/expirar-uploads-pendentes.use-case";
import { GerarLinkDownloadUseCase } from "./application/gerar-link-download.use-case";
import { ListarVideosUseCase } from "./application/listar-videos.use-case";
import { ARMAZENAMENTO_VIDEOS, CACHE_LISTAGEM, type CacheListagem, VIDEOS_REPOSITORIO } from "./application/portas";
import { RegistrarVideoUseCase } from "./application/registrar-video.use-case";
import { TratarFalhaDefinitivaUseCase } from "./application/tratar-falha-definitiva.use-case";
import { ArmazenamentoS3 } from "./infrastructure/armazenamento.s3";
import { CacheListagemRedis, criarClienteRedis } from "./infrastructure/cache-listagem.redis";
import { VideosPrismaRepositorio } from "./infrastructure/videos.prisma.repositorio";
import { ProcessamentoDlqConsumidor } from "./presentation/consumidores/processamento-dlq.consumidor";
import { UploadEventosConsumidor } from "./presentation/consumidores/upload-eventos.consumidor";
import { VideoEventosConsumidor } from "./presentation/consumidores/video-eventos.consumidor";
import { VideosController } from "./presentation/videos.controller";

const CONSUMIDORES = [UploadEventosConsumidor, VideoEventosConsumidor, ProcessamentoDlqConsumidor];

@Module({
	controllers: [VideosController],
	providers: [
		RegistrarVideoUseCase,
		ListarVideosUseCase,
		ConsultarVideoUseCase,
		GerarLinkDownloadUseCase,
		ExcluirVideoUseCase,
		AplicarEventoUploadUseCase,
		AplicarEventoProcessamentoUseCase,
		TratarFalhaDefinitivaUseCase,
		ExcluirDadosUsuarioUseCase,
		ExpirarUploadsPendentesUseCase,
		...CONSUMIDORES,
		JwtGuard,
		{ provide: CONFIG_VIDEOS, useFactory: lerConfigVideos },
		{ provide: CONFIG_JWT, useFactory: lerConfigJwt },
		{ provide: CHAVE_VERIFICACAO_JWT, useFactory: () => criarChaveRemota() },
		{ provide: VIDEOS_REPOSITORIO, useClass: VideosPrismaRepositorio },
		{
			provide: ARMAZENAMENTO_VIDEOS,
			useFactory: () => new ArmazenamentoS3(criarClienteAws(S3Client), process.env.S3_BUCKET_VIDEOS),
		},
		{ provide: CACHE_LISTAGEM, useFactory: () => new CacheListagemRedis(criarClienteRedis()) },
	],
	exports: [...CONSUMIDORES, ExpirarUploadsPendentesUseCase, VIDEOS_REPOSITORIO],
})
export class VideosModule implements OnModuleDestroy {
	constructor(@Inject(CACHE_LISTAGEM) private readonly cache: CacheListagem) {}

	onModuleDestroy(): void {
		if (this.cache instanceof CacheListagemRedis) this.cache.encerrar();
	}
}
