import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { type AppVideos, criarAppVideos } from "../../../../test/helpers/app-videos";
import { emitirToken, JOAO, MARIA, type UsuarioTeste } from "../../../../test/helpers/tokens";
import { StatusVideo } from "../domain/status-video";
import { Video } from "../domain/video";

const MB = 1024 * 1024;

describe("API de vídeos (HTTP)", () => {
	let contexto: AppVideos;
	let app: INestApplication;
	let tokenMaria: string;

	beforeEach(async () => {
		contexto = await criarAppVideos();
		app = contexto.app;
		tokenMaria = await emitirToken(MARIA);
	});

	afterEach(async () => {
		await app.close();
	});

	const http = () => request(app.getHttpServer());
	const comToken = (req: request.Test, token = tokenMaria) => req.set("Authorization", `Bearer ${token}`);

	function videoDe(usuario: UsuarioTeste, status: StatusVideo, ajustes: Parameters<typeof contexto.repositorio.colocar>[1] = {}) {
		const video = Video.criar({
			usuario,
			nomeArquivo: "aula.mp4",
			extensao: "mp4",
			contentType: "video/mp4",
			tamanhoBytes: 10 * MB,
			correlacaoId: "c1",
		});
		return contexto.repositorio.colocar(video, { status, ...ajustes });
	}

	describe("POST /api/videos", () => {
		const registrar = (corpo: object, token?: string) =>
			comToken(http().post("/api/videos").set("x-correlation-id", "corr-registro-1"), token).send(corpo);

		it("mp4 de 10 MB → 201 AGUARDANDO_UPLOAD com o formulário do S3 (chave só com UUIDs e metadata do contrato)", async () => {
			const resposta = await registrar({ nomeArquivo: "aula.mp4", tamanhoBytes: 10 * MB, contentType: "video/mp4" });

			expect(resposta.status).toBe(201);
			const { videoId, status, upload } = resposta.body;
			expect(status).toBe("AGUARDANDO_UPLOAD");
			expect(upload.campos).toMatchObject({
				key: `uploads/${MARIA.id}/${videoId}.mp4`,
				"Content-Type": "video/mp4",
				"x-amz-meta-correlacao-id": "corr-registro-1",
				"x-amz-meta-nome-arquivo": "aula.mp4",
				"x-amz-meta-email": MARIA.email,
				"x-amz-meta-nome": encodeURIComponent(MARIA.nome),
			});
			expect(contexto.armazenamento.uploads[0].tamanhoMaximo).toBe(524_288_000);
			const salvo = (await contexto.repositorio.buscar(MARIA.id, videoId))!.paraDados();
			expect(salvo).toMatchObject({
				status: StatusVideo.AGUARDANDO_UPLOAD,
				emailUsuario: MARIA.email,
				nomeUsuario: MARIA.nome,
				correlacaoId: "corr-registro-1",
				tamanhoBytes: 10 * MB,
			});
			expect(contexto.cache.invalidacoes).toEqual([MARIA.id]);
		});

		it("nome com acento, aspas e caminho: preservado em nomeArquivo, extensão em minúsculas, fora da chave", async () => {
			const nomeArquivo = 'Férias "2025".MOV';
			const resposta = await registrar({ nomeArquivo, tamanhoBytes: MB, contentType: "video/quicktime" });

			expect(resposta.status).toBe(201);
			const salvo = (await contexto.repositorio.buscar(MARIA.id, resposta.body.videoId))!.paraDados();
			expect(salvo).toMatchObject({ nomeArquivo, extensao: "mov" });
			expect(resposta.body.upload.campos.key).toBe(`uploads/${MARIA.id}/${resposta.body.videoId}.mov`);
			expect(resposta.body.upload.campos["x-amz-meta-nome-arquivo"]).toBe(encodeURIComponent(nomeArquivo));
		});

		it.each([
			["extensão .exe", { nomeArquivo: "virus.exe", tamanhoBytes: MB, contentType: "video/mp4" }, "EXTENSAO_NAO_SUPORTADA"],
			["mp4.exe", { nomeArquivo: "a.mp4.exe", tamanhoBytes: MB, contentType: "video/mp4" }, "EXTENSAO_NAO_SUPORTADA"],
			["600 MB", { nomeArquivo: "grande.mp4", tamanhoBytes: 600 * MB, contentType: "video/mp4" }, "TAMANHO_EXCEDIDO"],
			["image/png", { nomeArquivo: "a.mp4", tamanhoBytes: MB, contentType: "image/png" }, "CONTENT_TYPE_INVALIDO"],
			["tamanho zero", { nomeArquivo: "a.mp4", tamanhoBytes: 0, contentType: "video/mp4" }, "DADOS_INVALIDOS"],
			["nome vazio", { nomeArquivo: "", tamanhoBytes: MB, contentType: "video/mp4" }, "DADOS_INVALIDOS"],
			["campo a mais", { nomeArquivo: "a.mp4", tamanhoBytes: MB, contentType: "video/mp4", status: "CONCLUIDO" }, "DADOS_INVALIDOS"],
		])("%s → 400 %s", async (_caso, corpo, codigo) => {
			const resposta = await registrar(corpo);

			expect(resposta.status).toBe(400);
			expect(resposta.body.codigo).toBe(codigo);
			expect(contexto.repositorio.linhas.size).toBe(0);
		});

		it("corpo maior que 10 KB é recusado", async () => {
			const resposta = await registrar({ nomeArquivo: `${"a".repeat(11 * 1024)}.mp4`, tamanhoBytes: MB, contentType: "video/mp4" });

			expect(resposta.status).toBe(413);
			expect(resposta.body.codigo).toBe("CORPO_MUITO_GRANDE");
			expect(contexto.repositorio.linhas.size).toBe(0);
		});

		it("JSON malformado → 400 DADOS_INVALIDOS, não 500", async () => {
			const resposta = await comToken(http().post("/api/videos").set("Content-Type", "application/json")).send("{nao-json");

			expect(resposta.status).toBe(400);
			expect(resposta.body.codigo).toBe("DADOS_INVALIDOS");
		});

		it.each([
			["sem token", undefined],
			["token sem e-mail", () => emitirToken(MARIA, { semEmail: true })],
			["token vencido", () => emitirToken(MARIA, { exp: Math.floor(Date.now() / 1000) - 120 })],
		])("%s → 401 NAO_AUTENTICADO", async (_caso, gerar) => {
			const req = http().post("/api/videos");
			if (gerar) req.set("Authorization", `Bearer ${await gerar()}`);

			const resposta = await req.send({ nomeArquivo: "a.mp4", tamanhoBytes: MB, contentType: "video/mp4" });

			expect(resposta.status).toBe(401);
			expect(resposta.body.codigo).toBe("NAO_AUTENTICADO");
		});
	});

	describe("GET /api/videos", () => {
		it("só os vídeos do usuário, mais novos primeiro, com paginação e total", async () => {
			const antigo = videoDe(MARIA, StatusVideo.CONCLUIDO, { criadoEm: new Date("2026-12-01T10:00:00Z"), quantidadeFrames: 30 });
			const novo = videoDe(MARIA, StatusVideo.FALHOU, {
				criadoEm: new Date("2026-12-02T10:00:00Z"),
				erroCodigo: "SEM_FRAMES",
				erroMotivo: "Nenhum frame extraído.",
			});
			videoDe(JOAO, StatusVideo.NA_FILA);

			const resposta = await comToken(http().get("/api/videos?pagina=1&tamanho=20"));

			expect(resposta.status).toBe(200);
			expect(resposta.body).toMatchObject({ pagina: 1, tamanho: 20, total: 2 });
			expect(resposta.body.itens.map((v: { id: string }) => v.id)).toEqual([novo.id, antigo.id]);
			expect(resposta.body.itens[0]).toEqual({
				id: novo.id,
				nomeArquivo: "aula.mp4",
				status: "FALHOU",
				tamanhoBytes: 10 * MB,
				quantidadeFrames: null,
				criadoEm: "2026-12-02T10:00:00.000Z",
				atualizadoEm: expect.any(String),
				erro: { codigo: "SEM_FRAMES", motivo: "Nenhum frame extraído." },
			});
			expect(resposta.body.itens[1]).toMatchObject({ quantidadeFrames: 30, erro: null });
		});

		it("padrão pagina=1 e tamanho=20; segunda página traz o resto", async () => {
			for (let i = 0; i < 3; i++) videoDe(MARIA, StatusVideo.NA_FILA, { criadoEm: new Date(Date.UTC(2026, 11, 1 + i)) });

			expect((await comToken(http().get("/api/videos"))).body).toMatchObject({ pagina: 1, tamanho: 20, total: 3 });
			const segunda = await comToken(http().get("/api/videos?pagina=2&tamanho=2"));
			expect(segunda.body.itens).toHaveLength(1);
		});

		it.each(["tamanho=101", "tamanho=0", "pagina=0", "pagina=abc"])("%s → 400 DADOS_INVALIDOS", async (query) => {
			const resposta = await comToken(http().get(`/api/videos?${query}`));

			expect(resposta.status).toBe(400);
			expect(resposta.body.codigo).toBe("DADOS_INVALIDOS");
		});

		it("segunda chamada sai do cache, sem ir ao repositório", async () => {
			videoDe(MARIA, StatusVideo.NA_FILA);
			const listar = jest.spyOn(contexto.repositorio, "listar");

			const primeira = await comToken(http().get("/api/videos"));
			const segunda = await comToken(http().get("/api/videos"));

			expect(segunda.body).toEqual(primeira.body);
			expect(listar).toHaveBeenCalledTimes(1);
		});
	});

	describe("GET /api/videos/:id", () => {
		it("detalhe com tentativas e duração", async () => {
			const video = videoDe(MARIA, StatusVideo.CONCLUIDO, { tentativas: 2, duracaoProcessamentoMs: 4200, quantidadeFrames: 10 });

			const resposta = await comToken(http().get(`/api/videos/${video.id}`));

			expect(resposta.status).toBe(200);
			expect(resposta.body).toMatchObject({ id: video.id, status: "CONCLUIDO", tentativas: 2, duracaoProcessamentoMs: 4200 });
		});

		it.each([
			["de outro usuário", () => videoDe(JOAO, StatusVideo.CONCLUIDO).id],
			["inexistente", () => "00000000-0000-4000-8000-000000000000"],
			["id que não é UUID", () => "abc"],
		])("%s → 404 VIDEO_NAO_ENCONTRADO", async (_caso, id) => {
			const resposta = await comToken(http().get(`/api/videos/${id()}`));

			expect(resposta.status).toBe(404);
			expect(resposta.body.codigo).toBe("VIDEO_NAO_ENCONTRADO");
		});
	});

	describe("GET /api/videos/:id/download", () => {
		it("CONCLUIDO → 200 { url, expiraEm } do zip", async () => {
			const video = videoDe(MARIA, StatusVideo.CONCLUIDO, { chaveZip: `zips/${MARIA.id}/x.zip` });

			const resposta = await comToken(http().get(`/api/videos/${video.id}/download`));

			expect(resposta.status).toBe(200);
			expect(resposta.body).toEqual({ url: expect.stringContaining(`zips/${MARIA.id}/x.zip`), expiraEm: expect.any(String) });
		});

		it.each([StatusVideo.NA_FILA, StatusVideo.PROCESSANDO, StatusVideo.FALHOU])("%s → 409 VIDEO_NAO_CONCLUIDO", async (status) => {
			const video = videoDe(MARIA, status);

			const resposta = await comToken(http().get(`/api/videos/${video.id}/download`));

			expect(resposta.status).toBe(409);
			expect(resposta.body.codigo).toBe("VIDEO_NAO_CONCLUIDO");
		});

		it("vídeo de outro usuário → 404", async () => {
			const video = videoDe(JOAO, StatusVideo.CONCLUIDO, { chaveZip: `zips/${JOAO.id}/x.zip` });

			expect((await comToken(http().get(`/api/videos/${video.id}/download`))).status).toBe(404);
		});
	});

	describe("DELETE /api/videos/:id", () => {
		it("CONCLUIDO → 204, apaga original e zip e invalida o cache", async () => {
			const video = videoDe(MARIA, StatusVideo.CONCLUIDO, { chaveZip: `zips/${MARIA.id}/z.zip` });

			const resposta = await comToken(http().delete(`/api/videos/${video.id}`));

			expect(resposta.status).toBe(204);
			expect(contexto.armazenamento.apagados).toEqual([video.chaveUpload, `zips/${MARIA.id}/z.zip`]);
			expect(contexto.repositorio.linhas.has(video.id)).toBe(false);
			expect(contexto.cache.invalidacoes).toEqual([MARIA.id]);
		});

		it("NA_FILA → 204 apaga só o original (ainda não há zip)", async () => {
			const video = videoDe(MARIA, StatusVideo.NA_FILA);

			await comToken(http().delete(`/api/videos/${video.id}`)).expect(204);

			expect(contexto.armazenamento.apagados).toEqual([video.chaveUpload]);
		});

		it("PROCESSANDO → 409 VIDEO_EM_PROCESSAMENTO e nada é apagado", async () => {
			const video = videoDe(MARIA, StatusVideo.PROCESSANDO);

			const resposta = await comToken(http().delete(`/api/videos/${video.id}`));

			expect(resposta.status).toBe(409);
			expect(resposta.body.codigo).toBe("VIDEO_EM_PROCESSAMENTO");
			expect(contexto.armazenamento.apagados).toEqual([]);
			expect(contexto.repositorio.linhas.has(video.id)).toBe(true);
		});

		it("o processamento começa entre a leitura e a exclusão → 409", async () => {
			const video = videoDe(MARIA, StatusVideo.NA_FILA);
			jest.spyOn(contexto.repositorio, "excluir").mockImplementationOnce(async () => {
				contexto.repositorio.colocar(video, { status: StatusVideo.PROCESSANDO });
				return false;
			});

			const resposta = await comToken(http().delete(`/api/videos/${video.id}`));

			expect(resposta.status).toBe(409);
			expect(resposta.body.codigo).toBe("VIDEO_EM_PROCESSAMENTO");
		});

		it("outro DELETE apaga o vídeo no meio do caminho → 404", async () => {
			const video = videoDe(MARIA, StatusVideo.FALHOU);
			jest.spyOn(contexto.repositorio, "excluir").mockImplementationOnce(async () => {
				contexto.repositorio.linhas.delete(video.id);
				return false;
			});

			expect((await comToken(http().delete(`/api/videos/${video.id}`))).status).toBe(404);
		});

		it("vídeo de outro usuário → 404 e nada é apagado", async () => {
			const video = videoDe(JOAO, StatusVideo.CONCLUIDO);

			expect((await comToken(http().delete(`/api/videos/${video.id}`))).status).toBe(404);
			expect(contexto.repositorio.linhas.has(video.id)).toBe(true);
		});
	});
});
