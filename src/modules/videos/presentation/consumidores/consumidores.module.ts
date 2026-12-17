import { SQSClient } from "@aws-sdk/client-sqs";
import { Module } from "@nestjs/common";
import { criarClienteAws } from "../../../../common/aws/criar-cliente-aws";
import { VideosModule } from "../../videos.module";
import { CLIENTE_SQS, ConsumidoresSqs, FILAS_VIDEO, lerFilasVideo } from "./consumidores-sqs";

@Module({
	imports: [VideosModule],
	providers: [
		ConsumidoresSqs,
		{ provide: CLIENTE_SQS, useFactory: () => criarClienteAws(SQSClient) },
		{ provide: FILAS_VIDEO, useFactory: () => lerFilasVideo() },
	],
})
export class ConsumidoresModule {}
