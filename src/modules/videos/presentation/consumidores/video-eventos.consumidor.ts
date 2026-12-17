import { Injectable } from "@nestjs/common";
import { validarEnvelope } from "../../../../contratos/contratos";
import type { EnvelopeEvento } from "../../../mensageria/envelope";
import { AplicarEventoProcessamentoUseCase, type EventoProcessamento } from "../../application/aplicar-evento-processamento.use-case";
import { ExcluirDadosUsuarioUseCase } from "../../application/excluir-dados-usuario.use-case";

/**
 * Fila `hck-fiapx-video-eventos-<env>` (filtro: ProcessamentoIniciado, VideoProcessado e VideoFalhou do processor;
 * UsuarioExcluido do auth). Evento fora do contrato lança: a mensagem volta e, esgotado o redrive, vai para a DLQ com alerta.
 */
@Injectable()
export class VideoEventosConsumidor {
	constructor(
		private readonly aplicarProcessamento: AplicarEventoProcessamentoUseCase,
		private readonly excluirDadosUsuario: ExcluirDadosUsuarioUseCase,
	) {}

	async tratar(corpo: unknown): Promise<void> {
		const { valido, erros } = validarEnvelope(corpo);
		if (!valido) throw new Error(`Evento fora do contrato: ${erros.join("; ")}`);
		const evento = corpo as EnvelopeEvento<{ usuarioId: string }>;
		if (evento.tipo === "UsuarioExcluido") {
			await this.excluirDadosUsuario.executar(evento.payload.usuarioId, evento.eventoId);
		} else {
			await this.aplicarProcessamento.executar(evento as EventoProcessamento);
		}
	}
}
