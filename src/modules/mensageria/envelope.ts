import { randomUUID } from "node:crypto";

export type TipoEvento = "ProcessamentoIniciado" | "VideoProcessado" | "VideoFalhou" | "UsuarioExcluido";
export type OrigemEvento = "auth" | "video" | "processor";

/** Envelope dos eventos de domínio (`contratos/schemas/envelope.schema.json`). */
export interface EnvelopeEvento<T extends object = Record<string, unknown>> {
	eventoId: string;
	tipo: TipoEvento;
	versao: 1;
	ocorridoEm: string;
	origem: OrigemEvento;
	correlacaoId: string;
	payload: T;
}

/** Cria um evento novo: `eventoId` único, `versao` 1 e `ocorridoEm` agora. */
export function criarEnvelope<T extends object>(
	tipo: TipoEvento,
	payload: T,
	origem: OrigemEvento,
	correlacaoId: string,
): EnvelopeEvento<T> {
	return { eventoId: randomUUID(), tipo, versao: 1, ocorridoEm: new Date().toISOString(), origem, correlacaoId, payload };
}
