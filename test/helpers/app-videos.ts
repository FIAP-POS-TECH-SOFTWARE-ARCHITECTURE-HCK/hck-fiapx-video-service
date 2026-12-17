import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { configurarApp } from "../../src/app.setup";
import { CHAVE_VERIFICACAO_JWT, CONFIG_JWT } from "../../src/common/auth/jwt.guard";
import { CONFIG_VIDEOS, type ConfigVideos } from "../../src/modules/videos/application/config-videos";
import { ARMAZENAMENTO_VIDEOS, CACHE_LISTAGEM, VIDEOS_REPOSITORIO } from "../../src/modules/videos/application/portas";
import { VideosModule } from "../../src/modules/videos/videos.module";
import { chaveVerificacaoTeste, ISSUER_TESTE } from "./tokens";
import { ArmazenamentoFalso, CacheEmMemoria, VideosEmMemoriaRepositorio } from "./videos-em-memoria";

export type AppVideos = {
	app: INestApplication;
	repositorio: VideosEmMemoriaRepositorio;
	armazenamento: ArmazenamentoFalso;
	cache: CacheEmMemoria;
};

export const CONFIG_TESTE: ConfigVideos = { tamanhoMaximoBytes: 524_288_000, prazoUploadMinutos: 60 };

/** Sobe o módulo de vídeos de verdade, com banco, bucket e cache em memória e o JWKS de teste. */
export async function criarAppVideos(): Promise<AppVideos> {
	const repositorio = new VideosEmMemoriaRepositorio();
	const armazenamento = new ArmazenamentoFalso();
	const cache = new CacheEmMemoria();
	const modulo = await Test.createTestingModule({ imports: [VideosModule] })
		.overrideProvider(VIDEOS_REPOSITORIO)
		.useValue(repositorio)
		.overrideProvider(ARMAZENAMENTO_VIDEOS)
		.useValue(armazenamento)
		.overrideProvider(CACHE_LISTAGEM)
		.useValue(cache)
		.overrideProvider(CHAVE_VERIFICACAO_JWT)
		.useValue(chaveVerificacaoTeste)
		.overrideProvider(CONFIG_JWT)
		.useValue({ issuer: ISSUER_TESTE })
		.overrideProvider(CONFIG_VIDEOS)
		.useValue(CONFIG_TESTE)
		.compile();
	const app = configurarApp(modulo.createNestApplication({ logger: false }));
	await app.init();
	return { app, repositorio, armazenamento, cache };
}
