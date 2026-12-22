import { Test } from "@nestjs/testing";
import request from "supertest";
import { MetricsController } from "../metrics/metrics.controller";
import { HealthController } from "../../modules/health/health.controller";
import { criarAppVideos } from "../../../test/helpers/app-videos";
import { criarDocumentoOpenApi } from "./openapi";

describe("OpenAPI do video-service", () => {
	afterEach(() => {
		delete process.env.SWAGGER_HABILITADO;
	});

	it("documenta as rotas de /api/videos com Bearer, sem health e metrics", async () => {
		const { app } = await criarAppVideos();
		const doc = criarDocumentoOpenApi(app);
		await app.close();

		const metodos = Object.fromEntries(Object.entries(doc.paths).map(([caminho, item]) => [caminho, Object.keys(item).sort()]));
		expect(metodos).toEqual({
			"/api/videos": ["get", "post"],
			"/api/videos/{id}": ["delete", "get"],
			"/api/videos/{id}/download": ["get"],
		});
		expect(doc.components?.securitySchemes).toHaveProperty("bearer");
		expect(doc.paths["/api/videos"].post?.responses).toHaveProperty("201");
		expect(doc.paths["/api/videos/{id}/download"].get?.responses).toHaveProperty("409");
		expect(doc.components?.schemas).toHaveProperty("RegistrarVideoDto");
	});

	it("deixa /health e /metrics (rotas internas) fora do documento", async () => {
		const modulo = await Test.createTestingModule({ controllers: [HealthController, MetricsController] }).compile();
		const app = modulo.createNestApplication({ logger: false });
		const doc = criarDocumentoOpenApi(app);
		await app.close();
		expect(doc.paths).toEqual({});
	});

	it("serve a Swagger UI em /api/videos/docs só com SWAGGER_HABILITADO=true", async () => {
		process.env.SWAGGER_HABILITADO = "true";
		const ligado = await criarAppVideos();
		const json = await request(ligado.app.getHttpServer()).get("/api/videos/docs/json");
		const pagina = await request(ligado.app.getHttpServer()).get("/api/videos/docs");
		await ligado.app.close();
		expect(json.status).toBe(200);
		expect(Object.keys(json.body.paths)).toContain("/api/videos");
		expect(pagina.status).toBe(200);
		expect(pagina.text).toContain("swagger-ui");

		delete process.env.SWAGGER_HABILITADO;
		const desligado = await criarAppVideos();
		const semDocs = await request(desligado.app.getHttpServer()).get("/api/videos/docs/json");
		await desligado.app.close();
		expect(semDocs.status).toBe(404);
	});
});
