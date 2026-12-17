import { Injectable, Logger } from "@nestjs/common";
import { TratarFalhaDefinitivaUseCase } from "../../application/tratar-falha-definitiva.use-case";
import { paraCadaUpload } from "./uploads-do-evento-s3";

/**
 * Fila `hck-fiapx-processamento-<env>-dlq`: o evento de upload que o processador não conseguiu tratar em 3 tentativas
 * (erro transitório repetido, pod morto por falta de memória etc.) → FALHOU/ESGOTOU_TENTATIVAS e e-mail ao usuário.
 */
@Injectable()
export class ProcessamentoDlqConsumidor {
	private readonly logger = new Logger(ProcessamentoDlqConsumidor.name);

	constructor(private readonly tratarFalha: TratarFalhaDefinitivaUseCase) {}

	tratar(corpo: unknown): Promise<void> {
		return paraCadaUpload(corpo, this.logger, (upload, eTag) => this.tratarFalha.executar(upload, eTag));
	}
}
