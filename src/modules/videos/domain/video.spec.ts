import { type EventoVideo, StatusVideo } from "./status-video";
import { type DadosVideo, Video } from "./video";

const { AGUARDANDO_UPLOAD, NA_FILA, PROCESSANDO, CONCLUIDO, FALHOU, EXPIRADO } = StatusVideo;

const EVENTOS: Record<EventoVideo["tipo"], EventoVideo> = {
	UploadRecebido: { tipo: "UploadRecebido" },
	ProcessamentoIniciado: { tipo: "ProcessamentoIniciado", tentativa: 1 },
	VideoProcessado: {
		tipo: "VideoProcessado",
		chaveZip: "zips/u/v.zip",
		tamanhoZipBytes: 2048,
		quantidadeFrames: 12,
		duracaoProcessamentoMs: 3400,
	},
	VideoFalhou: { tipo: "VideoFalhou", codigo: "FORMATO_INVALIDO", motivo: "Não é um vídeo." },
	Expirou: { tipo: "Expirou" },
};

const ONTEM = new Date("2026-12-15T10:00:00Z");
const AGORA = new Date("2026-12-16T10:00:00Z");

function videoEm(status: StatusVideo, ajustes: Partial<DadosVideo> = {}): Video {
	const novo = Video.criar(
		{
			usuario: { id: "u1", email: "maria@exemplo.com", nome: "Maria" },
			nomeArquivo: "aula.mp4",
			extensao: "mp4",
			contentType: "video/mp4",
			tamanhoBytes: 1000,
			correlacaoId: "c1",
		},
		ONTEM,
	);
	return Video.restaurar({ ...novo.paraDados(), status, ...ajustes });
}

// Tabela de status do vídeo: [status, evento, resultado, status final]. "—" e "ignora" não mudam nada.
const TABELA: [StatusVideo, EventoVideo["tipo"], "MUDOU" | "IGNORADO", StatusVideo][] = [
	[AGUARDANDO_UPLOAD, "UploadRecebido", "MUDOU", NA_FILA],
	[AGUARDANDO_UPLOAD, "ProcessamentoIniciado", "MUDOU", PROCESSANDO],
	[AGUARDANDO_UPLOAD, "VideoProcessado", "MUDOU", CONCLUIDO],
	[AGUARDANDO_UPLOAD, "VideoFalhou", "MUDOU", FALHOU],
	[AGUARDANDO_UPLOAD, "Expirou", "MUDOU", EXPIRADO],
	[NA_FILA, "UploadRecebido", "IGNORADO", NA_FILA],
	[NA_FILA, "ProcessamentoIniciado", "MUDOU", PROCESSANDO],
	[NA_FILA, "VideoProcessado", "MUDOU", CONCLUIDO],
	[NA_FILA, "VideoFalhou", "MUDOU", FALHOU],
	[NA_FILA, "Expirou", "IGNORADO", NA_FILA],
	[PROCESSANDO, "UploadRecebido", "IGNORADO", PROCESSANDO],
	[PROCESSANDO, "ProcessamentoIniciado", "MUDOU", PROCESSANDO],
	[PROCESSANDO, "VideoProcessado", "MUDOU", CONCLUIDO],
	[PROCESSANDO, "VideoFalhou", "MUDOU", FALHOU],
	[PROCESSANDO, "Expirou", "IGNORADO", PROCESSANDO],
	[CONCLUIDO, "UploadRecebido", "IGNORADO", CONCLUIDO],
	[CONCLUIDO, "ProcessamentoIniciado", "IGNORADO", CONCLUIDO],
	[CONCLUIDO, "VideoProcessado", "IGNORADO", CONCLUIDO],
	[CONCLUIDO, "VideoFalhou", "IGNORADO", CONCLUIDO],
	[CONCLUIDO, "Expirou", "IGNORADO", CONCLUIDO],
	[FALHOU, "UploadRecebido", "IGNORADO", FALHOU],
	[FALHOU, "ProcessamentoIniciado", "IGNORADO", FALHOU],
	[FALHOU, "VideoProcessado", "IGNORADO", FALHOU],
	[FALHOU, "VideoFalhou", "IGNORADO", FALHOU],
	[FALHOU, "Expirou", "IGNORADO", FALHOU],
	[EXPIRADO, "UploadRecebido", "IGNORADO", EXPIRADO],
	[EXPIRADO, "ProcessamentoIniciado", "IGNORADO", EXPIRADO],
	[EXPIRADO, "VideoProcessado", "IGNORADO", EXPIRADO],
	[EXPIRADO, "VideoFalhou", "IGNORADO", EXPIRADO],
	[EXPIRADO, "Expirou", "IGNORADO", EXPIRADO],
];

describe("Video.transicionar", () => {
	it.each(TABELA)("%s + %s → %s, fica em %s", (de, tipo, resultado, para) => {
		const video = videoEm(de);
		const antes = video.paraDados();

		expect(video.transicionar(EVENTOS[tipo], AGORA)).toBe(resultado);

		expect(video.status).toBe(para);
		if (resultado === "IGNORADO") expect(video.paraDados()).toEqual(antes);
		else expect(video.paraDados().atualizadoEm).toEqual(AGORA);
	});

	it("ProcessamentoIniciado em PROCESSANDO soma uma tentativa", () => {
		const video = videoEm(PROCESSANDO, { tentativas: 1 });

		video.transicionar({ tipo: "ProcessamentoIniciado", tentativa: 1 });

		expect(video.paraDados().tentativas).toBe(2);
	});

	it("a tentativa informada pelo processador prevalece quando é maior", () => {
		const video = videoEm(NA_FILA);

		video.transicionar({ tipo: "ProcessamentoIniciado", tentativa: 3 });

		expect(video.paraDados().tentativas).toBe(3);
	});

	it("VideoProcessado grava zip, frames e duração", () => {
		const video = videoEm(PROCESSANDO);

		video.transicionar(EVENTOS.VideoProcessado);

		expect(video.paraDados()).toMatchObject({
			chaveZip: "zips/u/v.zip",
			tamanhoZipBytes: 2048,
			quantidadeFrames: 12,
			duracaoProcessamentoMs: 3400,
		});
	});

	it("VideoFalhou grava código e motivo", () => {
		const video = videoEm(PROCESSANDO);

		video.transicionar(EVENTOS.VideoFalhou);

		expect(video.paraDados()).toMatchObject({ erroCodigo: "FORMATO_INVALIDO", erroMotivo: "Não é um vídeo." });
	});

	it("VideoProcessado antes de ProcessamentoIniciado: conclui, e o início que chega depois é ignorado", () => {
		const video = videoEm(NA_FILA);

		expect(video.transicionar(EVENTOS.VideoProcessado)).toBe("MUDOU");
		expect(video.transicionar(EVENTOS.ProcessamentoIniciado)).toBe("IGNORADO");
		expect(video.status).toBe(CONCLUIDO);
	});
});

describe("Video", () => {
	it("nasce AGUARDANDO_UPLOAD, sem tentativas, com a chave de upload só com UUIDs", () => {
		const video = videoEm(AGUARDANDO_UPLOAD);

		expect(video.paraDados()).toMatchObject({ status: AGUARDANDO_UPLOAD, tentativas: 0, criadoEm: ONTEM });
		expect(video.chaveUpload).toBe(`uploads/u1/${video.id}.mp4`);
		expect(video.id).toMatch(/^[0-9a-f-]{36}$/);
	});

	it.each(Object.values(StatusVideo))("podeExcluir em %s", (status) => {
		expect(videoEm(status).podeExcluir()).toBe(status !== PROCESSANDO);
	});

	it("restaurar não compartilha o objeto de dados", () => {
		const dados = videoEm(NA_FILA).paraDados();
		const video = Video.restaurar(dados);

		video.transicionar(EVENTOS.VideoFalhou);

		expect(dados.status).toBe(NA_FILA);
	});
});
