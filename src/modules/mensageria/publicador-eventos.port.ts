import type { EnvelopeEvento } from "./envelope";

export const PUBLICADOR_EVENTOS = Symbol("PublicadorEventos");

/** Publica um evento já gravado no outbox (usado pelo RelayOutbox). */
export interface PublicadorEventos {
	publicar(evento: EnvelopeEvento): Promise<void>;
}
