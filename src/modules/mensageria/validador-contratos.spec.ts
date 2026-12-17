import { criarEnvelope } from "./envelope";
import { garantirEnvelopeValido } from "./validador-contratos";

describe("garantirEnvelopeValido", () => {
	it("aceita envelope do contrato", () => {
		const evento = criarEnvelope("UsuarioExcluido", { usuarioId: "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f" }, "auth", "c");

		expect(() => garantirEnvelopeValido(evento)).not.toThrow();
	});

	it("recusa payload fora do contrato, listando o erro", () => {
		const evento = criarEnvelope("UsuarioExcluido", { usuarioId: "nao-e-uuid" }, "auth", "c");

		expect(() => garantirEnvelopeValido(evento)).toThrow(/Evento UsuarioExcluido fora do contrato: .*usuarioId/);
	});
});
