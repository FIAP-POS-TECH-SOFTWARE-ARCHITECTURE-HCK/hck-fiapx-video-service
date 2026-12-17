import { Logger } from "@nestjs/common";
import { MARIA, JOAO, type UsuarioTeste } from "../../../../test/helpers/tokens";
import { CacheEmMemoria, VideosEmMemoriaRepositorio } from "../../../../test/helpers/videos-em-memoria";
import { transicoesVideos } from "../../../common/metrics/metricas-video";
import { StatusVideo } from "../domain/status-video";
import { Video } from "../domain/video";
import { ExpirarUploadsPendentesUseCase } from "./expirar-uploads-pendentes.use-case";

const AGORA = new Date("2026-12-16T12:00:00Z");
const minutosAtras = (m: number) => new Date(AGORA.getTime() - m * 60_000);

describe("ExpirarUploadsPendentesUseCase", () => {
	let repositorio: VideosEmMemoriaRepositorio;
	let cache: CacheEmMemoria;
	let caso: ExpirarUploadsPendentesUseCase;

	beforeEach(() => {
		jest.spyOn(Logger.prototype, "log").mockImplementation();
		repositorio = new VideosEmMemoriaRepositorio();
		cache = new CacheEmMemoria();
		caso = new ExpirarUploadsPendentesUseCase(repositorio, cache, { tamanhoMaximoBytes: 1, prazoUploadMinutos: 60 });
	});

	afterEach(() => jest.restoreAllMocks());

	function video(usuario: UsuarioTeste, status: StatusVideo, criadoEm: Date): Video {
		const novo = Video.criar(
			{ usuario, nomeArquivo: "a.mp4", extensao: "mp4", contentType: "video/mp4", tamanhoBytes: 1, correlacaoId: "c" },
			criadoEm,
		);
		return repositorio.colocar(novo, { status });
	}

	const statusDe = (v: Video) => repositorio.linhas.get(v.id)!.status;

	it("expira só os AGUARDANDO_UPLOAD com mais de 60 minutos, invalida o cache dos donos e conta a transição", async () => {
		const vencidoMaria = video(MARIA, StatusVideo.AGUARDANDO_UPLOAD, minutosAtras(61));
		const vencidoJoao = video(JOAO, StatusVideo.AGUARDANDO_UPLOAD, minutosAtras(120));
		const recente = video(MARIA, StatusVideo.AGUARDANDO_UPLOAD, minutosAtras(59));
		const naFila = video(MARIA, StatusVideo.NA_FILA, minutosAtras(300));
		const antes = (await transicoesVideos.get()).values.find((v) => v.labels.para === "EXPIRADO")?.value ?? 0;

		await expect(caso.executar(AGORA)).resolves.toBe(2);

		expect(statusDe(vencidoMaria)).toBe(StatusVideo.EXPIRADO);
		expect(statusDe(vencidoJoao)).toBe(StatusVideo.EXPIRADO);
		expect(statusDe(recente)).toBe(StatusVideo.AGUARDANDO_UPLOAD);
		expect(statusDe(naFila)).toBe(StatusVideo.NA_FILA);
		expect(cache.invalidacoes.sort()).toEqual([MARIA.id, JOAO.id].sort());
		const depois = (await transicoesVideos.get()).values.find(
			(v) => v.labels.de === "AGUARDANDO_UPLOAD" && v.labels.para === "EXPIRADO",
		);
		expect(depois!.value - antes).toBe(2);
	});

	it("sem a trava (outra réplica rodando) não faz nada", async () => {
		const vencido = video(MARIA, StatusVideo.AGUARDANDO_UPLOAD, minutosAtras(90));
		repositorio.travaOcupada = true;

		await expect(caso.executar(AGORA)).resolves.toBe(0);

		expect(statusDe(vencido)).toBe(StatusVideo.AGUARDANDO_UPLOAD);
		expect(cache.invalidacoes).toEqual([]);
	});

	it("nada vencido → 0, sem invalidar cache", async () => {
		video(MARIA, StatusVideo.AGUARDANDO_UPLOAD, minutosAtras(5));

		await expect(caso.executar(AGORA)).resolves.toBe(0);
		expect(cache.invalidacoes).toEqual([]);
	});
});
