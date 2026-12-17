import { Injectable } from "@nestjs/common";
import type { Prisma, Video as LinhaVideo } from "@prisma/client";
import { PrismaService } from "../../../common/prisma/prisma.service";
import { gravarNoOutbox } from "../../mensageria/outbox.prisma";
import type { Aplicacao, ResultadoEvento, VideosRepositorio } from "../application/portas";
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

	async aplicarEvento(
		chaveEvento: string,
		alvo: { usuarioId: string; videoId: string },
		aplicar: (video: Video) => Aplicacao,
	): Promise<ResultadoEvento> {
		return this.prisma.$transaction(async (tx) => {
			if (!(await registrarChave(tx, chaveEvento))) return { situacao: "DUPLICADO" };
			// Trava a linha: dois eventos do mesmo vídeo (upload e início do processamento) não se sobrescrevem.
			const travadas = await tx.$queryRaw<{ id: string }[]>`
				SELECT id FROM "Video" WHERE id = ${alvo.videoId}::uuid AND "usuarioId" = ${alvo.usuarioId}::uuid FOR UPDATE`;
			if (travadas.length === 0) return { situacao: "INEXISTENTE" };

			const video = paraDominio((await tx.video.findUnique({ where: { id: alvo.videoId } }))!);
			const de = video.status;
			const { resultado, publicar } = aplicar(video);
			if (resultado === "MUDOU") {
				const { id, ...dados } = paraLinha(video.paraDados());
				await tx.video.update({ where: { id }, data: dados });
			}
			if (publicar) await gravarNoOutbox(tx, publicar);
			return { situacao: "APLICADO", resultado, de, video };
		});
	}

	async excluirDoUsuario(usuarioId: string, chaveEvento: string): Promise<boolean> {
		return this.prisma.$transaction(async (tx) => {
			if (!(await registrarChave(tx, chaveEvento))) return false;
			await tx.video.deleteMany({ where: { usuarioId } });
			return true;
		});
	}
}

/** Insere a chave da mensagem; false se já existia (outra entrega da mesma mensagem já foi aplicada). */
async function registrarChave(tx: Prisma.TransactionClient, chave: string): Promise<boolean> {
	const inseridas =
		await tx.$executeRaw`INSERT INTO evento_processado (id, "criadoEm") VALUES (${chave}, now()) ON CONFLICT (id) DO NOTHING`;
	return inseridas > 0;
}
