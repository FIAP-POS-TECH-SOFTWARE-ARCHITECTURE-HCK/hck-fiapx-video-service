// Gera docs/openapi.json a partir dos controllers da API, sem banco nem AWS: as dependências
// dos controllers são simuladas e o guard de JWT é trocado por um que sempre libera.
// Uso: npm run openapi:exportar (o CI confere que o arquivo versionado está atualizado).
import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { Test } from "@nestjs/testing";
import { configurarApp } from "../src/app.setup";
import { JwtGuard } from "../src/common/auth/jwt.guard";
import { criarDocumentoOpenApi } from "../src/common/openapi/openapi";
import { VideosController } from "../src/modules/videos/presentation/videos.controller";

const DESTINO = "docs/openapi.json";

async function exportar(): Promise<void> {
	const modulo = await Test.createTestingModule({ controllers: [VideosController] })
		.useMocker(() => ({}))
		.overrideGuard(JwtGuard)
		.useValue({ canActivate: () => true })
		.compile();
	const app = configurarApp(modulo.createNestApplication({ logger: false }));
	const documento = criarDocumentoOpenApi(app);
	await app.close();
	writeFileSync(DESTINO, `${JSON.stringify(documento, null, "\t")}\n`);
	console.log(`${DESTINO}: ${Object.keys(documento.paths).length} caminhos`);
}

void exportar();
