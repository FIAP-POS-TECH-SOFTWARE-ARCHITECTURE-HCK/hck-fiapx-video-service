export const CONFIG_VIDEOS = Symbol("ConfigVideos");

export type ConfigVideos = {
	tamanhoMaximoBytes: number;
	prazoUploadMinutos: number;
};

const numero = (valor: string | undefined, padrao: number): number => {
	const n = Number(valor);
	return valor && Number.isInteger(n) && n > 0 ? n : padrao;
};

/** TAMANHO_MAXIMO_BYTES (padrão 500 MB) e PRAZO_UPLOAD_MINUTOS (padrão 60); valor inválido cai no padrão. */
export const lerConfigVideos = (): ConfigVideos => ({
	tamanhoMaximoBytes: numero(process.env.TAMANHO_MAXIMO_BYTES, 524_288_000),
	prazoUploadMinutos: numero(process.env.PRAZO_UPLOAD_MINUTOS, 60),
});
