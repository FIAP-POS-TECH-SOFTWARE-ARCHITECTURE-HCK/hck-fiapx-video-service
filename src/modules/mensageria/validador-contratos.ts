import { validarEnvelope } from "../../contratos/contratos";
import type { EnvelopeEvento } from "./envelope";

export { validarEnvelope };

/** Lança se o evento não segue o contrato (Ajv de `contratos/`): nada fora do contrato entra no outbox. */
export function garantirEnvelopeValido(evento: EnvelopeEvento): void {
	const { valido, erros } = validarEnvelope(evento);
	if (!valido) throw new Error(`Evento ${evento.tipo} fora do contrato: ${erros.join("; ")}`);
}
