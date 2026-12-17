import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { PrismaService } from "../../src/common/prisma/prisma.service";
import { criarEnvelope } from "../../src/modules/mensageria/envelope";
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

	it("aplicarEvento: mudança, chave e outbox na mesma transação; a mesma chave de novo não tem efeito", async () => {
		const video = novo(MARIA, new Date());
		await repositorio.criar(video);
		const alvo = { usuarioId: MARIA.id, videoId: video.id };
		const evento = criarEnvelope("UsuarioExcluido", { usuarioId: MARIA.id }, "video", "c1");
		const aplicar = (v: Video) => ({ resultado: v.transicionar({ tipo: "UploadRecebido" }), publicar: evento });

		const primeira = await repositorio.aplicarEvento("s3:chave:etag", alvo, aplicar);
		const segunda = await repositorio.aplicarEvento("s3:chave:etag", alvo, aplicar);

		expect(primeira).toMatchObject({ situacao: "APLICADO", resultado: "MUDOU", de: StatusVideo.AGUARDANDO_UPLOAD });
		expect(segunda).toEqual({ situacao: "DUPLICADO" });
		expect((await repositorio.buscar(MARIA.id, video.id))!.status).toBe(StatusVideo.NA_FILA);
		expect(await prisma.eventoProcessado.count({ where: { id: "s3:chave:etag" } })).toBe(1);
		expect(await prisma.outboxEvento.count({ where: { eventoId: evento.eventoId } })).toBe(1);
	});

	it("aplicarEvento: falha no meio desfaz tudo, inclusive a chave (a reentrega tenta de novo)", async () => {
		const video = novo(MARIA, new Date());
		await repositorio.criar(video);
		const alvo = { usuarioId: MARIA.id, videoId: video.id };
		const foraDoContrato = criarEnvelope("UsuarioExcluido", { usuarioId: "nao-e-uuid" }, "video", "c1");

		await expect(
			repositorio.aplicarEvento("evento-x", alvo, (v) => ({
				resultado: v.transicionar({ tipo: "UploadRecebido" }),
				publicar: foraDoContrato,
			})),
		).rejects.toThrow("fora do contrato");

		expect((await repositorio.buscar(MARIA.id, video.id))!.status).toBe(StatusVideo.AGUARDANDO_UPLOAD);
		expect(await prisma.eventoProcessado.count({ where: { id: "evento-x" } })).toBe(0);
	});

	it("aplicarEvento: dois eventos ao mesmo tempo no mesmo vídeo não se sobrescrevem (linha travada)", async () => {
		const video = novo(MARIA, new Date());
		await repositorio.criar(video);
		const alvo = { usuarioId: MARIA.id, videoId: video.id };

		await Promise.all([
			repositorio.aplicarEvento("upload", alvo, (v) => ({ resultado: v.transicionar({ tipo: "UploadRecebido" }) })),
			repositorio.aplicarEvento("processado", alvo, (v) => ({
				resultado: v.transicionar({
					tipo: "VideoProcessado",
					chaveZip: "zips/a/b.zip",
					tamanhoZipBytes: 10,
					quantidadeFrames: 1,
					duracaoProcessamentoMs: 1,
				}),
			})),
		]);

		expect((await repositorio.buscar(MARIA.id, video.id))!.status).toBe(StatusVideo.CONCLUIDO);
	});

	it("aplicarEvento: vídeo de outro usuário é INEXISTENTE", async () => {
		const video = novo(MARIA, new Date());
		await repositorio.criar(video);

		await expect(
			repositorio.aplicarEvento("e-outro", { usuarioId: JOAO.id, videoId: video.id }, (v) => ({
				resultado: v.transicionar({ tipo: "UploadRecebido" }),
			})),
		).resolves.toEqual({ situacao: "INEXISTENTE" });
	});

	it("excluirDoUsuario apaga só os vídeos do usuário, uma vez por evento", async () => {
		const deMaria = [novo(MARIA, new Date()), novo(MARIA, new Date())];
		const deJoao = novo(JOAO, new Date());
		for (const v of [...deMaria, deJoao]) await repositorio.criar(v);

		await expect(repositorio.excluirDoUsuario(MARIA.id, "evento-exclusao")).resolves.toBe(true);
		await expect(repositorio.excluirDoUsuario(MARIA.id, "evento-exclusao")).resolves.toBe(false);

		expect((await repositorio.listar(MARIA.id, 1, 10)).total).toBe(0);
		expect((await repositorio.listar(JOAO.id, 1, 10)).total).toBe(1);
	});

	it("expirarPendentes: só AGUARDANDO_UPLOAD criado antes do limite", async () => {
		const limite = new Date("2026-12-16T11:00:00Z");
		const vencido = novo(MARIA, new Date("2026-12-16T10:59:00Z"));
		const noPrazo = novo(MARIA, new Date("2026-12-16T11:01:00Z"));
		const naFila = novo(JOAO, new Date("2026-12-16T09:00:00Z"));
		naFila.transicionar({ tipo: "UploadRecebido" });
		for (const v of [vencido, noPrazo, naFila]) await repositorio.criar(v);

		await expect(repositorio.expirarPendentes(limite)).resolves.toEqual([{ id: vencido.id, usuarioId: MARIA.id }]);

		expect((await repositorio.buscar(MARIA.id, vencido.id))!.status).toBe(StatusVideo.EXPIRADO);
		expect((await repositorio.buscar(MARIA.id, noPrazo.id))!.status).toBe(StatusVideo.AGUARDANDO_UPLOAD);
		expect((await repositorio.buscar(JOAO.id, naFila.id))!.status).toBe(StatusVideo.NA_FILA);
		await expect(repositorio.contarPorStatus()).resolves.toEqual({ EXPIRADO: 1, AGUARDANDO_UPLOAD: 1, NA_FILA: 1 });
	});

	it("expirarPendentes: com a trava 7001 em outra conexão (outra réplica) não expira nada", async () => {
		const vencido = novo(MARIA, new Date("2026-12-01T00:00:00Z"));
		await repositorio.criar(vencido);
		let liberar!: () => void;
		const segurando = new Promise<void>((r) => (liberar = r));
		let travou!: () => void;
		const travada = new Promise<void>((r) => (travou = r));
		const outraReplica = prisma.$transaction(async (tx) => {
			await tx.$executeRaw`SELECT pg_advisory_xact_lock(7001)`;
			travou();
			await segurando;
		});
		await travada;

		await expect(repositorio.expirarPendentes(new Date())).resolves.toBeNull();
		liberar();
		await outraReplica;

		expect((await repositorio.buscar(MARIA.id, vencido.id))!.status).toBe(StatusVideo.AGUARDANDO_UPLOAD);
		await expect(repositorio.expirarPendentes(new Date())).resolves.toHaveLength(1);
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
