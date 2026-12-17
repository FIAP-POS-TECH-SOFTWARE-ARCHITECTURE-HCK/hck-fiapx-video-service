import { EXTENSOES_ACEITAS, extensaoValida } from "./extensoes";

describe("extensaoValida", () => {
	it.each(EXTENSOES_ACEITAS)("aceita .%s", (extensao) => {
		expect(extensaoValida(`video.${extensao}`)).toBe(extensao);
	});

	it.each([
		["a.MOV", "mov"],
		['Férias "2025".MOV', "mov"],
		["../../etc/passwd.mp4", "mp4"],
		["meu.video.WebM", "webm"],
	])("%s → %s (sem diferenciar maiúsculas)", (nome, esperado) => {
		expect(extensaoValida(nome)).toBe(esperado);
	});

	it.each(["a.mp4.exe", "a.exe", "sem-extensao", "a.", ".mp4x", "mp4"])("%s → null", (nome) => {
		expect(extensaoValida(nome)).toBeNull();
	});
});
