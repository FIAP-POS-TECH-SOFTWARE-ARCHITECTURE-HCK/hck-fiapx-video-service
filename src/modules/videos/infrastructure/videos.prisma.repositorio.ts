import { Injectable } from "@nestjs/common";
import type { Video as LinhaVideo } from "@prisma/client";
import { PrismaService } from "../../../common/prisma/prisma.service";
import type { VideosRepositorio } from "../application/portas";
import { StatusVideo } from "../domain/status-video";
import { type DadosVideo, Video } from "../domain/video";

export const paraDominio = (linha: LinhaVideo): Video =>
	Video.restaurar({
		...linha,
		status: linha.status as StatusVideo,
		tamanhoBytes: Number(linha.tamanhoBytes),
		tamanhoZipBytes: linha.tamanhoZipBytes === null ? null : Number(linha.tamanhoZipBytes),
	});

export const paraLinha = (dados: DadosVideo) => ({
	...dados,
	tamanhoBytes: BigInt(dados.tamanhoBytes),
	tamanhoZipBytes: dados.tamanhoZipBytes === null ? null : BigInt(dados.tamanhoZipBytes),
});

@Injectable()
export class VideosPrismaRepositorio implements VideosRepositorio {
	constructor(private readonly prisma: PrismaService) {}

	async criar(video: Video): Promise<void> {
		await this.prisma.video.create({ data: paraLinha(video.paraDados()) });
	}

	async buscar(usuarioId: string, id: string): Promise<Video | null> {
		const linha = await this.prisma.video.findFirst({ where: { id, usuarioId } });
		return linha ? paraDominio(linha) : null;
	}

	async listar(usuarioId: string, pagina: number, tamanho: number): Promise<{ itens: Video[]; total: number }> {
		const [linhas, total] = await this.prisma.$transaction([
			this.prisma.video.findMany({
				where: { usuarioId },
				orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
				skip: (pagina - 1) * tamanho,
				take: tamanho,
			}),
			this.prisma.video.count({ where: { usuarioId } }),
		]);
		return { itens: linhas.map(paraDominio), total };
	}

	async excluir(usuarioId: string, id: string): Promise<boolean> {
		const { count } = await this.prisma.video.deleteMany({ where: { id, usuarioId, status: { not: StatusVideo.PROCESSANDO } } });
		return count > 0;
	}
}
