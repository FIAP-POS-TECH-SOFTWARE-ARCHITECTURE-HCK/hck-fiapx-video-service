import { lerConfigVideos } from "./config-videos";

describe("lerConfigVideos", () => {
	const original = { ...process.env };
	afterEach(() => {
		process.env = { ...original };
	});

	it("padrões: 500 MB e 60 minutos", () => {
		delete process.env.TAMANHO_MAXIMO_BYTES;
		delete process.env.PRAZO_UPLOAD_MINUTOS;

		expect(lerConfigVideos()).toEqual({ tamanhoMaximoBytes: 524_288_000, prazoUploadMinutos: 60 });
	});

	it("lê do ambiente e ignora valor inválido", () => {
		process.env.TAMANHO_MAXIMO_BYTES = "1024";
		process.env.PRAZO_UPLOAD_MINUTOS = "-5";

		expect(lerConfigVideos()).toEqual({ tamanhoMaximoBytes: 1024, prazoUploadMinutos: 60 });
	});
});
