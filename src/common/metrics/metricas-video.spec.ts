import { falhasVideos, registrarTransicao, transicoesVideos } from "./metricas-video";
import { registroMetricas } from "./metricas";

const valor = async (contador: typeof transicoesVideos | typeof falhasVideos, labels: Record<string, string>) =>
	(await contador.get()).values.find((v) => Object.entries(labels).every(([k, x]) => (v.labels as Record<string, unknown>)[k] === x))
		?.value ?? 0;

describe("métricas de vídeo", () => {
	beforeEach(() => {
		transicoesVideos.reset();
		falhasVideos.reset();
	});

	it("transição incrementa fiapx_videos_transicoes_total{de,para}", async () => {
		registrarTransicao("AGUARDANDO_UPLOAD", "NA_FILA");
		registrarTransicao("AGUARDANDO_UPLOAD", "NA_FILA");

		expect(await valor(transicoesVideos, { de: "AGUARDANDO_UPLOAD", para: "NA_FILA" })).toBe(2);
		expect(await registroMetricas.metrics()).toContain('fiapx_videos_transicoes_total{de="AGUARDANDO_UPLOAD",para="NA_FILA"} 2');
	});

	it("FALHOU também conta a falha pelo código (sem código: DESCONHECIDO)", async () => {
		registrarTransicao("PROCESSANDO", "FALHOU", "SEM_FRAMES");
		registrarTransicao("NA_FILA", "FALHOU", null);

		expect(await valor(falhasVideos, { codigo: "SEM_FRAMES" })).toBe(1);
		expect(await valor(falhasVideos, { codigo: "DESCONHECIDO" })).toBe(1);
	});

	it("mesmo status ou quantidade zero não conta", async () => {
		registrarTransicao("PROCESSANDO", "PROCESSANDO");
		registrarTransicao("AGUARDANDO_UPLOAD", "EXPIRADO", null, 0);

		expect((await transicoesVideos.get()).values).toEqual([]);
	});
});
