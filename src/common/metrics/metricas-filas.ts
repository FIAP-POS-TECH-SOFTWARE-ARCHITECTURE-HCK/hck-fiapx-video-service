import { CloudWatchClient, GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import { GetQueueAttributesCommand, SQSClient } from "@aws-sdk/client-sqs";
import { Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { Gauge } from "prom-client";
import { registroMetricas } from "./metricas";

/** Id da trava (advisory lock) do job de métricas de fila: só uma réplica consulta a AWS por vez. */
export const TRAVA_METRICAS_FILAS = 7002;
export const INTERVALO_FILAS_MS = 30_000;

/** Mensagens em cada fila (o mesmo valor em todas as réplicas que já atualizaram: no painel, usar max, não sum). */
export const gaugeFilaMensagens = new Gauge({
	name: "fiapx_fila_mensagens",
	help: "Mensagens nas filas SQS, visíveis e em voo",
	labelNames: ["fila", "tipo"] as const,
	registers: [registroMetricas],
});

export const gaugeFilaIdade = new Gauge({
	name: "fiapx_fila_idade_mais_antiga_segundos",
	help: "Idade da mensagem mais antiga da fila, em segundos (some se o CloudWatch estiver bloqueado)",
	labelNames: ["fila"] as const,
	registers: [registroMetricas],
});

export type FilaMonitorada = { nome: string; nomeCompleto: string; url: string };

/** Executa `fn` só se conseguir a trava; devolve se executou. */
export type ComTrava = (fn: () => Promise<void>) => Promise<boolean>;

const FILAS_DO_CONTRATO = ["processamento", "upload-eventos", "video-eventos", "notificacao"];

/**
 * Deriva as filas do contrato (02-contratos §1) e suas DLQs a partir da URL da DLQ do processamento
 * (`.../hck-fiapx-processamento-<env>-dlq`): mesmo prefixo, mesmo ambiente. Nome da métrica: sem prefixo e sem `-<env>`.
 */
export function filasParaMetricas(urlDlqProcessamento: string | undefined): FilaMonitorada[] {
	const encontrado = /^(.*\/)hck-fiapx-processamento-([^/-]+)-dlq$/.exec(urlDlqProcessamento ?? "");
	if (!encontrado) return [];
	const [, base, ambiente] = encontrado;
	return FILAS_DO_CONTRATO.flatMap((nome) =>
		[nome, `${nome}-dlq`].map((n) => {
			const nomeCompleto = n.endsWith("-dlq") ? `hck-fiapx-${n.slice(0, -4)}-${ambiente}-dlq` : `hck-fiapx-${n}-${ambiente}`;
			return { nome: n, nomeCompleto, url: `${base}${nomeCompleto}` };
		}),
	);
}

/** Expõe a profundidade das filas (SQS) e a idade da mais antiga (CloudWatch, opcional) a cada 30 s. */
export class MetricasFilas {
	private readonly logger = new Logger(MetricasFilas.name);
	private avisouCloudWatch = false;

	constructor(
		private readonly sqs: SQSClient,
		private readonly cloudWatch: CloudWatchClient,
		private readonly filas: FilaMonitorada[],
		private readonly comTrava: ComTrava,
	) {
		if (filas.length === 0) {
			this.logger.warn({
				evento: "metricas_filas.sem_filas",
				detalhe: "SQS_PROCESSAMENTO_DLQ_URL ausente ou fora do padrão hck-fiapx-processamento-<env>-dlq; métricas de fila desligadas",
			});
		}
	}

	@Interval(INTERVALO_FILAS_MS)
	async atualizar(): Promise<void> {
		if (this.filas.length === 0) return;
		try {
			await this.comTrava(async () => {
				await Promise.all(this.filas.map((fila) => this.atualizarMensagens(fila)));
				await this.atualizarIdades();
			});
		} catch (erro) {
			this.logger.error({ evento: "metricas_filas.falha", erro: (erro as Error).message });
		}
	}

	private async atualizarMensagens(fila: FilaMonitorada): Promise<void> {
		try {
			const { Attributes } = await this.sqs.send(
				new GetQueueAttributesCommand({
					QueueUrl: fila.url,
					AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"],
				}),
			);
			gaugeFilaMensagens.set({ fila: fila.nome, tipo: "visiveis" }, Number(Attributes?.ApproximateNumberOfMessages ?? 0));
			gaugeFilaMensagens.set({ fila: fila.nome, tipo: "em_voo" }, Number(Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0));
		} catch (erro) {
			// Sem valor é melhor que valor velho: o alerta de DLQ não pode se apoiar num número desatualizado.
			gaugeFilaMensagens.remove({ fila: fila.nome, tipo: "visiveis" });
			gaugeFilaMensagens.remove({ fila: fila.nome, tipo: "em_voo" });
			this.logger.error({ evento: "metricas_filas.falha_fila", fila: fila.nome, erro: (erro as Error).message });
		}
	}

	/** Sem permissão no CloudWatch (LabRole) a idade fica sem valor; o aviso sai uma vez até voltar a funcionar. */
	private async atualizarIdades(): Promise<void> {
		try {
			const fim = new Date();
			const { MetricDataResults } = await this.cloudWatch.send(
				new GetMetricDataCommand({
					StartTime: new Date(fim.getTime() - 5 * 60_000),
					EndTime: fim,
					ScanBy: "TimestampDescending",
					MetricDataQueries: this.filas.map((fila, i) => ({
						Id: `q${i}`,
						MetricStat: {
							Metric: {
								Namespace: "AWS/SQS",
								MetricName: "ApproximateAgeOfOldestMessage",
								Dimensions: [{ Name: "QueueName", Value: fila.nomeCompleto }],
							},
							Period: 60,
							Stat: "Maximum",
						},
						ReturnData: true,
					})),
				}),
			);
			gaugeFilaIdade.reset();
			for (const resultado of MetricDataResults ?? []) {
				const fila = this.filas[Number(resultado.Id?.slice(1))];
				// ScanBy descendente: o primeiro valor é o ponto mais recente (a fila esvaziada volta a 0 sem esperar a janela).
				const maisRecente = resultado.Values?.[0];
				if (fila && maisRecente !== undefined) gaugeFilaIdade.set({ fila: fila.nome }, maisRecente);
			}
			this.avisouCloudWatch = false;
		} catch (erro) {
			gaugeFilaIdade.reset();
			if (this.avisouCloudWatch) return;
			this.avisouCloudWatch = true;
			this.logger.warn({
				evento: "metricas_filas.cloudwatch_indisponivel",
				erro: (erro as Error).name,
				detalhe: "a idade da mensagem mais antiga fica sem valor; a profundidade das filas segue",
			});
		}
	}
}
