import type { Video as LinhaVideo } from "@prisma/client";
import type { PrismaService } from "../../../common/prisma/prisma.service";
import { StatusVideo } from "../domain/status-video";
import { Video } from "../domain/video";
import { paraDominio, paraLinha, VideosPrismaRepositorio } from "./videos.prisma.repositorio";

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

	it("excluir só apaga fora de PROCESSANDO e devolve se apagou", async () => {
		const { prisma, repositorio } = prismaFalso();

		await expect(repositorio.excluir("u1", "v1")).resolves.toBe(true);
		expect(prisma.video.deleteMany).toHaveBeenCalledWith({ where: { id: "v1", usuarioId: "u1", status: { not: "PROCESSANDO" } } });

		prisma.video.deleteMany.mockResolvedValueOnce({ count: 0 });
		await expect(repositorio.excluir("u1", "v1")).resolves.toBe(false);
	});
});
