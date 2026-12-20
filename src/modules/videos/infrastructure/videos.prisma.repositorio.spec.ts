import type { Video as LinhaVideo } from "@prisma/client";
import type { PrismaService } from "../../../common/prisma/prisma.service";
import { criarEnvelope } from "../../mensageria/envelope";
import { StatusVideo } from "../domain/status-video";
import { Video } from "../domain/video";
import { paraDominio, paraLinha, TRAVA_EXPIRACAO, VideosPrismaRepositorio } from "./videos.prisma.repositorio";

const linha: LinhaVideo = {
	id: "7d9e4b2c-1f3a-4e5b-8c6d-2b3c4d5e6f70",
	usuarioId: "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f",
	nomeArquivo: "aula.mp4",
	extensao: "mp4",
	contentType: "video/mp4",
	tamanhoBytes: 1048576n,
	status: "CONCLUIDO",
	tentativas: 1,
	quantidadeFrames: 12,
	tamanhoZipBytes: 4096n,
	chaveZip: "zips/u/v.zip",
	duracaoProcessamentoMs: 900,
	erroCodigo: null,
	erroMotivo: null,
	emailUsuario: "maria@exemplo.com",
	nomeUsuario: "Maria",
	correlacaoId: "c1",
	criadoEm: new Date("2026-12-16T10:00:00Z"),
	atualizadoEm: new Date("2026-12-16T10:01:00Z"),
};

function prismaFalso() {
	const video = {
		create: jest.fn().mockResolvedValue(linha),
		findFirst: jest.fn().mockResolvedValue(null),
		findMany: jest.fn().mockResolvedValue([linha]),
		count: jest.fn().mockResolvedValue(1),
		deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
	};
	const prisma = { video, $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)) };
	return { prisma, repositorio: new VideosPrismaRepositorio(prisma as unknown as PrismaService) };
}

describe("VideosPrismaRepositorio", () => {
	it("converte BigInt ↔ number nos dois sentidos", () => {
		const dados = paraDominio(linha).paraDados();
		expect(dados).toMatchObject({ tamanhoBytes: 1048576, tamanhoZipBytes: 4096, status: StatusVideo.CONCLUIDO });
		expect(paraLinha(dados)).toMatchObject({ tamanhoBytes: 1048576n, tamanhoZipBytes: 4096n });

		const semZip = paraDominio({ ...linha, tamanhoZipBytes: null }).paraDados();
		expect(semZip.tamanhoZipBytes).toBeNull();
		expect(paraLinha(semZip).tamanhoZipBytes).toBeNull();
	});

	it("criar grava todos os campos", async () => {
		const { prisma, repositorio } = prismaFalso();

		await repositorio.criar(paraDominio(linha));

		expect(prisma.video.create).toHaveBeenCalledWith({ data: paraLinha(paraDominio(linha).paraDados()) });
	});

	it("buscar sempre filtra pelo dono", async () => {
		const { prisma, repositorio } = prismaFalso();
		prisma.video.findFirst.mockResolvedValueOnce(linha);

		const video = await repositorio.buscar("u1", "v1");

		expect(prisma.video.findFirst).toHaveBeenCalledWith({ where: { id: "v1", usuarioId: "u1" } });
		expect(video).toBeInstanceOf(Video);
		await expect(repositorio.buscar("u1", "v2")).resolves.toBeNull();
	});

	it("listar pagina por criadoEm desc (desempate por id), só do dono, com total", async () => {
		const { prisma, repositorio } = prismaFalso();

		const { itens, total } = await repositorio.listar("u1", 3, 10);

		expect(prisma.video.findMany).toHaveBeenCalledWith({
			where: { usuarioId: "u1" },
			orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
			skip: 20,
			take: 10,
		});
		expect(prisma.video.count).toHaveBeenCalledWith({ where: { usuarioId: "u1" } });
		expect(itens).toHaveLength(1);
		expect(total).toBe(1);
	});

	describe("aplicarEvento (transação falsa)", () => {
		function comTransacao(opcoes: { chaveNova: boolean; existe: boolean; status?: StatusVideo }) {
			const tx = {
				$executeRaw: jest.fn().mockResolvedValue(opcoes.chaveNova ? 1 : 0),
				$queryRaw: jest.fn().mockResolvedValue(opcoes.existe ? [{ id: linha.id }] : []),
				video: {
					findUnique: jest.fn().mockResolvedValue({ ...linha, status: opcoes.status ?? "NA_FILA" }),
					update: jest.fn(),
					deleteMany: jest.fn(),
				},
				outboxEvento: { create: jest.fn() },
			};
			const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
			return { tx, repositorio: new VideosPrismaRepositorio(prisma as unknown as PrismaService) };
		}
		const alvo = { usuarioId: linha.usuarioId, videoId: linha.id };

		it("chave já registrada → DUPLICADO, sem ler o vídeo", async () => {
			const { tx, repositorio } = comTransacao({ chaveNova: false, existe: true });
			const aplicar = jest.fn();

			await expect(repositorio.aplicarEvento("e1", alvo, aplicar)).resolves.toEqual({ situacao: "DUPLICADO" });
			expect(aplicar).not.toHaveBeenCalled();
			expect(tx.$queryRaw).not.toHaveBeenCalled();
		});

		it("vídeo não encontrado (ou de outro usuário) → INEXISTENTE", async () => {
			const { repositorio } = comTransacao({ chaveNova: true, existe: false });

			await expect(repositorio.aplicarEvento("e1", alvo, jest.fn())).resolves.toEqual({ situacao: "INEXISTENTE" });
		});

		it("transição que muda → grava a linha (sem trocar o id) e o evento no outbox", async () => {
			const { tx, repositorio } = comTransacao({ chaveNova: true, existe: true, status: StatusVideo.NA_FILA });
			const evento = criarEnvelope("UsuarioExcluido", { usuarioId: linha.usuarioId }, "video", "c1");

			const resultado = await repositorio.aplicarEvento("e1", alvo, (video) => ({
				resultado: video.transicionar({ tipo: "VideoFalhou", codigo: "SEM_FRAMES", motivo: "Sem frames." }),
				publicar: evento,
			}));

			expect(resultado).toMatchObject({ situacao: "APLICADO", resultado: "MUDOU", de: StatusVideo.NA_FILA });
			const update = tx.video.update.mock.calls[0][0];
			expect(update.where).toEqual({ id: linha.id });
			expect(update.data).not.toHaveProperty("id");
			expect(update.data).toMatchObject({ status: "FALHOU", erroCodigo: "SEM_FRAMES", tamanhoBytes: 1048576n });
			expect(tx.outboxEvento.create).toHaveBeenCalledWith({
				data: { eventoId: evento.eventoId, tipo: "UsuarioExcluido", corpo: evento },
			});
		});

		it("transição ignorada → não grava nada além da chave", async () => {
			const { tx, repositorio } = comTransacao({ chaveNova: true, existe: true, status: StatusVideo.CONCLUIDO });

			const resultado = await repositorio.aplicarEvento("e1", alvo, (video) => ({
				resultado: video.transicionar({ tipo: "Expirou" }),
			}));

			expect(resultado).toMatchObject({ situacao: "APLICADO", resultado: "IGNORADO" });
			expect(tx.video.update).not.toHaveBeenCalled();
			expect(tx.outboxEvento.create).not.toHaveBeenCalled();
		});

		it("excluirDoUsuario apaga todos os vídeos do usuário só na primeira entrega", async () => {
			const nova = comTransacao({ chaveNova: true, existe: true });
			await expect(nova.repositorio.excluirDoUsuario("u1", "e1")).resolves.toBe(true);
			expect(nova.tx.video.deleteMany).toHaveBeenCalledWith({ where: { usuarioId: "u1" } });

			const repetida = comTransacao({ chaveNova: false, existe: true });
			await expect(repetida.repositorio.excluirDoUsuario("u1", "e1")).resolves.toBe(false);
			expect(repetida.tx.video.deleteMany).not.toHaveBeenCalled();
		});
	});

	describe("expirarPendentes", () => {
		function comTrava(travou: boolean) {
			const tx = {
				$queryRaw: jest
					.fn()
					.mockResolvedValueOnce([{ travou }])
					.mockResolvedValueOnce([{ id: "v1", usuarioId: "u1" }]),
			};
			const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
			return { tx, repositorio: new VideosPrismaRepositorio(prisma as unknown as PrismaService) };
		}

		it("com a trava 7001 da transação, expira e devolve os vídeos", async () => {
			const { tx, repositorio } = comTrava(true);
			const limite = new Date("2026-12-16T11:00:00Z");

			await expect(repositorio.expirarPendentes(limite)).resolves.toEqual([{ id: "v1", usuarioId: "u1" }]);

			const [trava, valorTrava] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray, number];
			expect(trava.join("?")).toContain("pg_try_advisory_xact_lock");
			expect(valorTrava).toBe(TRAVA_EXPIRACAO);
			const [update, valorLimite] = tx.$queryRaw.mock.calls[1] as [TemplateStringsArray, Date];
			expect(update.join("?")).toMatch(/UPDATE "Video" SET status = 'EXPIRADO'.*WHERE status = 'AGUARDANDO_UPLOAD'/s);
			expect(valorLimite).toBe(limite);
		});

		it("sem a trava → null, sem UPDATE", async () => {
			const { tx, repositorio } = comTrava(false);

			await expect(repositorio.expirarPendentes(new Date())).resolves.toBeNull();
			expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
		});
	});

	describe("executarComTrava", () => {
		function comTrava(travou: boolean) {
			const tx = { $queryRaw: jest.fn().mockResolvedValue([{ travou }]) };
			const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
			return { tx, repositorio: new VideosPrismaRepositorio(prisma as unknown as PrismaService) };
		}

		it("com a trava, roda a função e devolve true", async () => {
			const { tx, repositorio } = comTrava(true);
			const fn = jest.fn().mockResolvedValue(undefined);

			await expect(repositorio.executarComTrava(7002, fn)).resolves.toBe(true);

			const [sql, chave] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray, number];
			expect(sql.join("?")).toContain("pg_try_advisory_xact_lock");
			expect(chave).toBe(7002);
			expect(fn).toHaveBeenCalledTimes(1);
		});

		it("sem a trava, não roda e devolve false", async () => {
			const { repositorio } = comTrava(false);
			const fn = jest.fn();

			await expect(repositorio.executarComTrava(7002, fn)).resolves.toBe(false);
			expect(fn).not.toHaveBeenCalled();
		});
	});

	it("contarPorStatus agrupa por status", async () => {
		const { prisma, repositorio } = prismaFalso();
		Object.assign(prisma.video, {
			groupBy: jest.fn().mockResolvedValue([
				{ status: "CONCLUIDO", _count: { _all: 3 } },
				{ status: "FALHOU", _count: { _all: 1 } },
			]),
		});

		await expect(repositorio.contarPorStatus()).resolves.toEqual({ CONCLUIDO: 3, FALHOU: 1 });
	});

	it("excluir só apaga fora de PROCESSANDO e devolve se apagou", async () => {
		const { prisma, repositorio } = prismaFalso();

		await expect(repositorio.excluir("u1", "v1")).resolves.toBe(true);
		expect(prisma.video.deleteMany).toHaveBeenCalledWith({ where: { id: "v1", usuarioId: "u1", status: { not: "PROCESSANDO" } } });

		prisma.video.deleteMany.mockResolvedValueOnce({ count: 0 });
		await expect(repositorio.excluir("u1", "v1")).resolves.toBe(false);
	});
});
