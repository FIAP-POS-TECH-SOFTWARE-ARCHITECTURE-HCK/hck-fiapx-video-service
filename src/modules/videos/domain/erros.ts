import { ErroDominio } from "../../../common/errors/erro-dominio";
import { EXTENSOES_ACEITAS } from "./extensoes";

export class ExtensaoNaoSuportada extends ErroDominio {
	constructor() {
		super("EXTENSAO_NAO_SUPORTADA", `Formato não suportado. Use: ${EXTENSOES_ACEITAS.join(", ")}`, 400);
	}
}

export class TamanhoExcedido extends ErroDominio {
	constructor(maximoBytes: number) {
		super("TAMANHO_EXCEDIDO", `O vídeo passa do limite de ${Math.floor(maximoBytes / 1024 / 1024)} MB`, 400);
	}
}

export class ContentTypeInvalido extends ErroDominio {
	constructor() {
		super("CONTENT_TYPE_INVALIDO", "O tipo do arquivo precisa ser de vídeo (video/*)", 400);
	}
}

/** Também para vídeo de outro usuário: a resposta não revela que o id existe. */
export class VideoNaoEncontrado extends ErroDominio {
	constructor() {
		super("VIDEO_NAO_ENCONTRADO", "Vídeo não encontrado", 404);
	}
}

export class VideoNaoConcluido extends ErroDominio {
	constructor() {
		super("VIDEO_NAO_CONCLUIDO", "O zip só fica disponível quando o processamento termina", 409);
	}
}

export class VideoEmProcessamento extends ErroDominio {
	constructor() {
		super("VIDEO_EM_PROCESSAMENTO", "O vídeo está sendo processado; tente excluir quando terminar", 409);
	}
}
