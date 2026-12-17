import type { Logger } from "@nestjs/common";
import { validarEventoS3 } from "../../../../contratos/contratos";
import {
	ChaveUploadInvalida,
	ehEventoDeTesteS3,
	extrairUpload,
	type RecordS3,
	type UploadRecebido,
} from "../../../../contratos/extrair-upload";

type RecordComEtag = RecordS3 & { s3: { object: { eTag?: string; sequencer?: string } } };

/**
 * Chama `tratar` para cada upload do evento do S3, um record por vez (a mensagem só é apagada depois de todos).
 * Descartam a mensagem sem erro, porque repetir não adianta: o `s3:TestEvent` da configuração do bucket, o JSON fora
 * do formato do S3 e a chave fora do padrão `uploads/<uuid>/<uuid>.<ext>`.
 */
export async function paraCadaUpload(
	corpo: unknown,
	logger: Logger,
	tratar: (upload: UploadRecebido, eTag: string) => Promise<unknown>,
): Promise<void> {
	if (ehEventoDeTesteS3(corpo)) return;
	const { valido, erros } = validarEventoS3(corpo);
	if (!valido) {
		logger.error({ evento: "s3.evento_invalido", erros });
		return;
	}
	for (const record of (corpo as { Records: RecordComEtag[] }).Records) {
		let upload: UploadRecebido;
		try {
			[upload] = extrairUpload({ Records: [record] });
		} catch (erro) {
			if (!(erro instanceof ChaveUploadInvalida)) throw erro;
			logger.warn({ evento: "s3.chave_invalida" }, "chave de upload inválida");
			continue;
		}
		const { eTag, sequencer } = record.s3.object;
		await tratar(upload, eTag ?? sequencer ?? "sem-etag");
	}
}
