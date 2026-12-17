import { randomUUID } from "node:crypto";
import type { ExtensaoVideo } from "./extensoes";
import { type CodigoFalha, type EventoVideo, StatusVideo } from "./status-video";
import { TRANSICOES } from "./transicoes";

export type DadosVideo = {
	id: string;
	usuarioId: string;
	nomeArquivo: string;
	extensao: string;
	contentType: string;
	tamanhoBytes: number;
	status: StatusVideo;
	tentativas: number;
	quantidadeFrames: number | null;
	tamanhoZipBytes: number | null;
	chaveZip: string | null;
	duracaoProcessamentoMs: number | null;
	erroCodigo: string | null;
	erroMotivo: string | null;
	emailUsuario: string;
	nomeUsuario: string;
	correlacaoId: string;
	criadoEm: Date;
	atualizadoEm: Date;
};

export type NovoVideo = {
	usuario: { id: string; email: string; nome: string };
	nomeArquivo: string;
	extensao: ExtensaoVideo;
	contentType: string;
	tamanhoBytes: number;
	correlacaoId: string;
};

export type ResultadoTransicao = "MUDOU" | "IGNORADO";

/** Vídeo de um usuário. Os campos mudam só por `transicionar`, que segue a tabela de `TRANSICOES`. */
export class Video {
	private constructor(private dados: DadosVideo) {}

	static criar(novo: NovoVideo, agora = new Date()): Video {
		return new Video({
			id: randomUUID(),
			usuarioId: novo.usuario.id,
			nomeArquivo: novo.nomeArquivo,
			extensao: novo.extensao,
			contentType: novo.contentType,
			tamanhoBytes: novo.tamanhoBytes,
			status: StatusVideo.AGUARDANDO_UPLOAD,
			tentativas: 0,
			quantidadeFrames: null,
			tamanhoZipBytes: null,
			chaveZip: null,
			duracaoProcessamentoMs: null,
			erroCodigo: null,
			erroMotivo: null,
			emailUsuario: novo.usuario.email,
			nomeUsuario: novo.usuario.nome,
			correlacaoId: novo.correlacaoId,
			criadoEm: agora,
			atualizadoEm: agora,
		});
	}

	static restaurar(dados: DadosVideo): Video {
		return new Video({ ...dados });
	}

	get id(): string {
		return this.dados.id;
	}
	get usuarioId(): string {
		return this.dados.usuarioId;
	}
	get status(): StatusVideo {
		return this.dados.status;
	}
	get nomeArquivo(): string {
		return this.dados.nomeArquivo;
	}
	get chaveZip(): string | null {
		return this.dados.chaveZip;
	}

	/** Onde o original fica no bucket: só UUIDs e a extensão, nunca o nome enviado pelo usuário. */
	get chaveUpload(): string {
		return `uploads/${this.dados.usuarioId}/${this.dados.id}.${this.dados.extensao}`;
	}

	/** Cópia dos dados para persistir e para montar as respostas. */
	paraDados(): DadosVideo {
		return { ...this.dados };
	}

	/** Só não se exclui durante o processamento: o processador ainda está lendo o original e gravando o zip. */
	podeExcluir(): boolean {
		return this.dados.status !== StatusVideo.PROCESSANDO;
	}

	transicionar(evento: EventoVideo, agora = new Date()): ResultadoTransicao {
		const destino = TRANSICOES[this.dados.status][evento.tipo];
		if (destino === "PERMANECE" || destino === "IGNORA") return "IGNORADO";
		if (destino === "CONTA_TENTATIVA") {
			const tentativa = (evento as { tentativa: number }).tentativa;
			this.dados.tentativas = Math.max(this.dados.tentativas + 1, tentativa);
		} else {
			this.dados.status = destino;
			this.aplicarCampos(evento);
		}
		this.dados.atualizadoEm = agora;
		return "MUDOU";
	}

	private aplicarCampos(evento: EventoVideo): void {
		switch (evento.tipo) {
			case "ProcessamentoIniciado":
				this.dados.tentativas = Math.max(this.dados.tentativas + 1, evento.tentativa);
				break;
			case "VideoProcessado":
				this.dados.chaveZip = evento.chaveZip;
				this.dados.tamanhoZipBytes = evento.tamanhoZipBytes;
				this.dados.quantidadeFrames = evento.quantidadeFrames;
				this.dados.duracaoProcessamentoMs = evento.duracaoProcessamentoMs;
				break;
			case "VideoFalhou":
				this.falhar(evento.codigo, evento.motivo);
				break;
			default:
				break;
		}
	}

	private falhar(codigo: CodigoFalha, motivo: string): void {
		this.dados.erroCodigo = codigo;
		this.dados.erroMotivo = motivo;
	}
}
