import { Logger } from "@nestjs/common";
import { MARIA } from "../../../../test/helpers/tokens";
import { VideosEmMemoriaRepositorio } from "../../../../test/helpers/videos-em-memoria";
import { videosPorStatus } from "../../../common/metrics/metricas-video";
import type { ExpirarUploadsPendentesUseCase } from "../application/expirar-uploads-pendentes.use-case";
import { StatusVideo } from "../domain/status-video";
import { Video } from "../domain/video";
import { AgendadorVideos } from "./agendador";

const gauge = async () => Object.fromEntries((await videosPorStatus.get()).values.map((v) => [v.labels.status, v.value]));

describe("AgendadorVideos", () => {
	let erro: jest.SpyInstance;

	beforeEach(() => {
		erro = jest.spyOn(Logger.prototype, "error").mockImplementation();
		videosPorStatus.reset();
	});

	afterEach(() => jest.restoreAllMocks());

	it("expirarPendentes chama o caso de uso e só loga se ele falhar", async () => {
		const executar = jest.fn().mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("banco fora"));
		const agendador = new AgendadorVideos({ executar } as unknown as ExpirarUploadsPendentesUseCase, new VideosEmMemoriaRepositorio());

		await agendador.expirarPendentes();
		await expect(agendador.expirarPendentes()).resolves.toBeUndefined();

		expect(executar).toHaveBeenCalledTimes(2);
		expect(erro).toHaveBeenCalledWith(expect.objectContaining({ evento: "agendador.falha_expiracao", erro: "banco fora" }));
	});

	it("atualiza fiapx_videos_por_status com todos os status (0 nos vazios)", async () => {
		const repositorio = new VideosEmMemoriaRepositorio();
		const novo = () =>
			Video.criar({
				usuario: MARIA,
				nomeArquivo: "a.mp4",
				extensao: "mp4",
				contentType: "video/mp4",
				tamanhoBytes: 1,
				correlacaoId: "c",
			});
		repositorio.colocar(novo(), { status: StatusVideo.CONCLUIDO });
		repositorio.colocar(novo(), { status: StatusVideo.CONCLUIDO });
		repositorio.colocar(novo(), { status: StatusVideo.FALHOU });
		const agendador = new AgendadorVideos({} as ExpirarUploadsPendentesUseCase, repositorio);

		await agendador.atualizarContagemPorStatus();

		expect(await gauge()).toEqual({
			AGUARDANDO_UPLOAD: 0,
			NA_FILA: 0,
			PROCESSANDO: 0,
			CONCLUIDO: 2,
			FALHOU: 1,
			EXPIRADO: 0,
		});
	});

	it("falha na contagem só é logada", async () => {
		const repositorio = new VideosEmMemoriaRepositorio();
		jest.spyOn(repositorio, "contarPorStatus").mockRejectedValueOnce(new Error("banco fora"));

		await new AgendadorVideos({} as ExpirarUploadsPendentesUseCase, repositorio).atualizarContagemPorStatus();

		expect(erro).toHaveBeenCalledWith(expect.objectContaining({ evento: "agendador.falha_contagem" }));
	});
});
