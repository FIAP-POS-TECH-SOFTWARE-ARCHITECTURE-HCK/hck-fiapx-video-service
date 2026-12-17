import { registrarTransicao } from "../../../common/metrics/metricas-video";
import type { ResultadoEvento } from "./portas";

/** Métrica de transição quando o evento mudou o status (tentativa a mais em PROCESSANDO não conta). */
export function contarTransicao(resultado: ResultadoEvento): void {
	if (resultado.situacao !== "APLICADO" || resultado.resultado !== "MUDOU") return;
	const { status, erroCodigo } = resultado.video.paraDados();
	registrarTransicao(resultado.de, status, erroCodigo);
}
