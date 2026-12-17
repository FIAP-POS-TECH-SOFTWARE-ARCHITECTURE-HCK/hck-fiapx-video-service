import { Injectable, PipeTransform } from "@nestjs/common";
import { VideoNaoEncontrado } from "../domain/erros";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id que não é UUID não pode existir: 404, igual a qualquer vídeo que não é do usuário. */
@Injectable()
export class IdVideoPipe implements PipeTransform<string, string> {
	transform(valor: string): string {
		if (!UUID.test(valor)) throw new VideoNaoEncontrado();
		return valor.toLowerCase();
	}
}
