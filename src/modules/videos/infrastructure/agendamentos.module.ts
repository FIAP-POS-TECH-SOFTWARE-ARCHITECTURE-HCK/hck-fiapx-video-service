import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { SQSClient } from "@aws-sdk/client-sqs";
import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { criarClienteAws } from "../../../common/aws/criar-cliente-aws";
import { filasParaMetricas, MetricasFilas, TRAVA_METRICAS_FILAS } from "../../../common/metrics/metricas-filas";
import { VIDEOS_REPOSITORIO, type VideosRepositorio } from "../application/portas";
import { VideosModule } from "../videos.module";
import { AgendadorVideos } from "./agendador";

@Module({
	imports: [ScheduleModule.forRoot(), VideosModule],
	providers: [
		AgendadorVideos,
		{
			provide: MetricasFilas,
			inject: [VIDEOS_REPOSITORIO],
			useFactory: (videos: VideosRepositorio) =>
				new MetricasFilas(
					criarClienteAws(SQSClient),
					criarClienteAws(CloudWatchClient),
					filasParaMetricas(process.env.SQS_PROCESSAMENTO_DLQ_URL),
					(fn) => videos.executarComTrava(TRAVA_METRICAS_FILAS, fn),
				),
		},
	],
})
export class AgendamentosModule {}
