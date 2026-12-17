import { SNSClient } from "@aws-sdk/client-sns";
import { Module } from "@nestjs/common";
import { criarClienteAws } from "../../common/aws/criar-cliente-aws";
import { PUBLICADOR_EVENTOS } from "./publicador-eventos.port";
import { RelayOutbox } from "./relay-outbox";
import { SnsPublicador } from "./sns-publicador";

@Module({
	providers: [
		{
			provide: PUBLICADOR_EVENTOS,
			useFactory: () => new SnsPublicador(criarClienteAws(SNSClient), process.env.SNS_TOPICO_EVENTOS_ARN),
		},
		RelayOutbox,
	],
})
export class MensageriaModule {}
