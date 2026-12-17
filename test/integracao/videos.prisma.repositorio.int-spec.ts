import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { PrismaService } from "../../src/common/prisma/prisma.service";
import { StatusVideo } from "../../src/modules/videos/domain/status-video";
import { Video } from "../../src/modules/videos/domain/video";
import { VideosPrismaRepositorio } from "../../src/modules/videos/infrastructure/videos.prisma.repositorio";
import { iniciarPostgres } from "../helpers/postgres";
import { aplicarMigrations } from "../helpers/prisma";
import { JOAO, MARIA, type UsuarioTeste } from "../helpers/tokens";

describe("VideosPrismaRepositorio no Postgres", () => {
	let postgres: StartedPostgreSqlContainer;
	let prisma: PrismaService;
	let repositorio: VideosPrismaRepositorio;

	beforeAll(async () => {
		postgres = await iniciarPostgres("fiapx_video_teste");
		aplicarMigrations();
		prisma = new PrismaService();
		await prisma.onModuleInit();
		repositorio = new VideosPrismaRepositorio(prisma);
	});

	afterAll(async () => {
		await prisma?.onModuleDestroy();
		await postgres?.stop();
	});

	beforeEach(async () => {
		await prisma.video.deleteMany();
	});

	const novo = (usuario: UsuarioTeste, criadoEm: Date, nomeArquivo = "aula.mp4") =>
		Video.criar(
			{ usuario, nomeArquivo, extensao: "mp4", contentType: "video/mp4", tamanhoBytes: 600 * 1024 * 1024, correlacaoId: "c1" },
			criadoEm,
		);

	it("grava e lê de volta todos os campos, inclusive tamanho acima de 2 GB e nome com acento", async () => {
		const video = novo(MARIA, new Date("2026-12-16T10:00:00Z"), 'Férias "2025".mp4');
		video.transicionar({
			tipo: "VideoProcessado",
			chaveZip: `zips/${MARIA.id}/${video.id}.zip`,
			tamanhoZipBytes: 3 * 1024 ** 3,
			quantidadeFrames: 600,
			duracaoProcessamentoMs: 42_000,
		});

		await repositorio.criar(video);

		expect((await repositorio.buscar(MARIA.id, video.id))!.paraDados()).toEqual(video.paraDados());
	});

	it("vídeo de outro usuário não aparece na busca", async () => {
		const video = novo(MARIA, new Date());
		await repositorio.criar(video);

		await expect(repositorio.buscar(JOAO.id, video.id)).resolves.toBeNull();
	});

	it("lista só os do usuário, mais novos primeiro, paginando", async () => {
		const datas = ["2026-12-01", "2026-12-03", "2026-12-02"].map((d) => new Date(`${d}T10:00:00Z`));
		const videos = datas.map((d) => novo(MARIA, d));
		for (const v of videos) await repositorio.criar(v);
		await repositorio.criar(novo(JOAO, new Date("2026-12-04T10:00:00Z")));

		const primeira = await repositorio.listar(MARIA.id, 1, 2);
		const segunda = await repositorio.listar(MARIA.id, 2, 2);

		expect(primeira.total).toBe(3);
		expect(primeira.itens.map((v) => v.id)).toEqual([videos[1].id, videos[2].id]);
		expect(segunda.itens.map((v) => v.id)).toEqual([videos[0].id]);
	});

	it("excluir não apaga em PROCESSANDO nem vídeo de outro usuário", async () => {
		const processando = novo(MARIA, new Date());
		processando.transicionar({ tipo: "ProcessamentoIniciado", tentativa: 1 });
		const concluido = novo(MARIA, new Date());
		for (const v of [processando, concluido]) await repositorio.criar(v);

		await expect(repositorio.excluir(MARIA.id, processando.id)).resolves.toBe(false);
		await expect(repositorio.excluir(JOAO.id, concluido.id)).resolves.toBe(false);
		await expect(repositorio.excluir(MARIA.id, concluido.id)).resolves.toBe(true);

		expect((await repositorio.buscar(MARIA.id, processando.id))!.status).toBe(StatusVideo.PROCESSANDO);
		await expect(repositorio.buscar(MARIA.id, concluido.id)).resolves.toBeNull();
	});
});
