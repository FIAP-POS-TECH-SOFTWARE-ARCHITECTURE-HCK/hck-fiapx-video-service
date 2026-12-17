import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { PrismaService } from "../../common/prisma/prisma.service";
import type { EnvelopeEvento } from "./envelope";
import { PUBLICADOR_EVENTOS, type PublicadorEventos } from "./publicador-eventos.port";

const LOTE = 50;
const intervaloMs = (): number => Number(process.env.OUTBOX_INTERVALO_MS ?? 2000);

/**
 * Publica no SNS os eventos pendentes do outbox a cada OUTBOX_INTERVALO_MS e marca `publicadoEm`.
 * As linhas ficam travadas (FOR UPDATE SKIP LOCKED) enquanto publica: outra réplica pega as seguintes.
 * Com o SNS fora do ar o evento fica pendente e sai na próxima volta, com o mesmo `eventoId`.
 */
@Injectable()
export class RelayOutbox implements OnApplicationBootstrap, OnModuleDestroy {
	private readonly logger = new Logger(RelayOutbox.name);
	private timer?: NodeJS.Timeout;
	private execucao?: Promise<void>;

	constructor(
		private readonly prisma: PrismaService,
		@Inject(PUBLICADOR_EVENTOS) private readonly publicador: PublicadorEventos,
	) {}

	onApplicationBootstrap(): void {
		this.timer = setInterval(() => this.tick(), intervaloMs());
	}

	async onModuleDestroy(): Promise<void> {
		clearInterval(this.timer);
		await this.execucao;
	}

	async publicarPendentes(): Promise<number> {
		return this.prisma.$transaction(
			async (tx) => {
				const linhas = await tx.$queryRaw<{ id: string; corpo: EnvelopeEvento }[]>`
					SELECT id, corpo FROM outbox_evento
					WHERE "publicadoEm" IS NULL
					ORDER BY "criadoEm"
					LIMIT ${LOTE}
					FOR UPDATE SKIP LOCKED`;
				const publicados: string[] = [];
				for (const linha of linhas) {
					try {
						await this.publicador.publicar(linha.corpo);
						publicados.push(linha.id);
					} catch (erro) {
						this.logger.warn({ evento: "outbox.falha_publicacao", eventoId: linha.corpo.eventoId, erro: (erro as Error).message });
						break;
					}
				}
				if (publicados.length > 0) {
					await tx.outboxEvento.updateMany({ where: { id: { in: publicados } }, data: { publicadoEm: new Date() } });
				}
				return publicados.length;
			},
			{ maxWait: 5_000, timeout: 60_000 },
		);
	}

	private tick(): void {
		if (this.execucao) return;
		this.execucao = this.publicarPendentes()
			.then(() => undefined)
			.catch((erro: unknown) => this.logger.error({ evento: "outbox.erro_relay", erro: (erro as Error).message }))
			.finally(() => (this.execucao = undefined));
	}
}
