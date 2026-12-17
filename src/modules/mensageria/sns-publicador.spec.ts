import { PublishCommand, type SNSClient } from "@aws-sdk/client-sns";
import { criarEnvelope } from "./envelope";
import { SnsPublicador } from "./sns-publicador";

const TOPICO = "arn:aws:sns:us-east-1:000000000000:hck-fiapx-eventos-local";

describe("SnsPublicador", () => {
	it("publica o envelope como JSON com MessageAttributes tipo, origem e correlacaoId", async () => {
		const send = jest.fn().mockResolvedValue({});
		const publicador = new SnsPublicador({ send } as unknown as SNSClient, TOPICO);
		const evento = criarEnvelope("UsuarioExcluido", { usuarioId: "u1" }, "auth", "corr-1");

		await publicador.publicar(evento);

		const comando = send.mock.calls[0][0] as PublishCommand;
		expect(comando).toBeInstanceOf(PublishCommand);
		expect(comando.input).toEqual({
			TopicArn: TOPICO,
			Message: JSON.stringify(evento),
			MessageAttributes: {
				tipo: { DataType: "String", StringValue: "UsuarioExcluido" },
				origem: { DataType: "String", StringValue: "auth" },
				correlacaoId: { DataType: "String", StringValue: "corr-1" },
			},
		});
		expect(send.mock.calls[0][1].abortSignal).toBeInstanceOf(AbortSignal);
	});

	it("falha do SNS sobe para o chamador (o relay mantém o evento pendente)", async () => {
		const publicador = new SnsPublicador(
			{ send: jest.fn().mockRejectedValue(new Error("fora do ar")) } as unknown as SNSClient,
			TOPICO,
		);

		await expect(publicador.publicar(criarEnvelope("UsuarioExcluido", {}, "auth", "c"))).rejects.toThrow("fora do ar");
	});

	it("sem o ARN do tópico não dá para criar o publicador", () => {
		expect(() => new SnsPublicador({} as SNSClient, undefined)).toThrow("SNS_TOPICO_EVENTOS_ARN não definido");
	});
});
