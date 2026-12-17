import { PublishCommand, type SNSClient } from "@aws-sdk/client-sns";
import type { EnvelopeEvento } from "./envelope";
import type { PublicadorEventos } from "./publicador-eventos.port";

const TIMEOUT_PUBLICACAO_MS = 10_000;

const texto = (valor: string) => ({ DataType: "String", StringValue: valor });

/** Publica no tópico de eventos com os MessageAttributes do envelope (tipo e origem alimentam o FilterPolicy). */
export class SnsPublicador implements PublicadorEventos {
	private readonly topicoArn: string;

	constructor(
		private readonly sns: SNSClient,
		topicoArn: string | undefined,
	) {
		if (!topicoArn) throw new Error("SNS_TOPICO_EVENTOS_ARN não definido");
		this.topicoArn = topicoArn;
	}

	async publicar(evento: EnvelopeEvento): Promise<void> {
		await this.sns.send(
			new PublishCommand({
				TopicArn: this.topicoArn,
				Message: JSON.stringify(evento),
				MessageAttributes: { tipo: texto(evento.tipo), origem: texto(evento.origem), correlacaoId: texto(evento.correlacaoId) },
			}),
			{ abortSignal: AbortSignal.timeout(TIMEOUT_PUBLICACAO_MS) },
		);
	}
}
