import type { Prisma } from "@prisma/client";
import type { PrismaService } from "../../common/prisma/prisma.service";
import type { EnvelopeEvento } from "./envelope";
import { garantirEnvelopeValido } from "./validador-contratos";

type ClienteOutbox = Pick<PrismaService, "outboxEvento"> | Prisma.TransactionClient;

/**
 * Comando que grava o evento no outbox. Use dentro da mesma transação da mudança de estado
 * (`prisma.$transaction([mudanca, gravarNoOutbox(prisma, evento)])` ou com o `tx` da transação interativa).
 */
export function gravarNoOutbox(prisma: ClienteOutbox, evento: EnvelopeEvento) {
	garantirEnvelopeValido(evento);
	return prisma.outboxEvento.create({
		data: { eventoId: evento.eventoId, tipo: evento.tipo, corpo: evento as unknown as Prisma.InputJsonObject },
	});
}
