import { criarEnvelope } from "./envelope";
import { validarEnvelope } from "./validador-contratos";

describe("criarEnvelope", () => {
	it("gera eventoId uuid, versao 1 e ocorridoEm agora, válido no contrato", () => {
		const antes = Date.now();
		const evento = criarEnvelope("UsuarioExcluido", { usuarioId: "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f" }, "auth", "correlacao-1");

		expect(evento).toMatchObject({ tipo: "UsuarioExcluido", versao: 1, origem: "auth", correlacaoId: "correlacao-1" });
		expect(evento.eventoId).toMatch(/^[0-9a-f-]{36}$/);
		expect(Date.parse(evento.ocorridoEm)).toBeGreaterThanOrEqual(antes - 1);
		expect(validarEnvelope(evento)).toEqual({ valido: true, erros: [] });
	});

	it("cada evento tem um eventoId diferente", () => {
		const a = criarEnvelope("UsuarioExcluido", { usuarioId: "x" }, "auth", "c");
		const b = criarEnvelope("UsuarioExcluido", { usuarioId: "x" }, "auth", "c");

		expect(a.eventoId).not.toBe(b.eventoId);
	});
});
