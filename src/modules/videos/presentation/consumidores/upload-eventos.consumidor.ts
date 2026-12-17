import { Injectable, Logger } from "@nestjs/common";
import { AplicarEventoUploadUseCase } from "../../application/aplicar-evento-upload.use-case";
import { paraCadaUpload } from "./uploads-do-evento-s3";

/** Fila `hck-fiapx-upload-eventos-<env>`: o arquivo chegou ao bucket → NA_FILA. */
@Injectable()
export class UploadEventosConsumidor {
	private readonly logger = new Logger(UploadEventosConsumidor.name);

	constructor(private readonly aplicarUpload: AplicarEventoUploadUseCase) {}

	tratar(corpo: unknown): Promise<void> {
		return paraCadaUpload(corpo, this.logger, (upload, eTag) => this.aplicarUpload.executar(upload, eTag));
	}
}
