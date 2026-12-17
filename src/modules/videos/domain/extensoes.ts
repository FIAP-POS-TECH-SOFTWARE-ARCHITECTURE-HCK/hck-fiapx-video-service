/** Formatos aceitos (os mesmos do projeto original). */
export const EXTENSOES_ACEITAS = ["mp4", "avi", "mov", "mkv", "wmv", "flv", "webm"] as const;

export type ExtensaoVideo = (typeof EXTENSOES_ACEITAS)[number];

const ACEITAS = new Set<string>(EXTENSOES_ACEITAS);

/** Extensão do nome do arquivo em minúsculas, se for um formato aceito; `null` caso contrário (`a.mp4.exe` → null). */
export function extensaoValida(nomeArquivo: string): ExtensaoVideo | null {
	const ponto = nomeArquivo.lastIndexOf(".");
	if (ponto < 0) return null;
	const extensao = nomeArquivo.slice(ponto + 1).toLowerCase();
	return ACEITAS.has(extensao) ? (extensao as ExtensaoVideo) : null;
}
