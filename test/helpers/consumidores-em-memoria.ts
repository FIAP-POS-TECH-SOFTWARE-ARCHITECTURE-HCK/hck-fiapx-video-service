import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AplicarEventoProcessamentoUseCase } from "../../src/modules/videos/application/aplicar-evento-processamento.use-case";
import { AplicarEventoUploadUseCase } from "../../src/modules/videos/application/aplicar-evento-upload.use-case";
import { ExcluirDadosUsuarioUseCase } from "../../src/modules/videos/application/excluir-dados-usuario.use-case";
import { TratarFalhaDefinitivaUseCase } from "../../src/modules/videos/application/tratar-falha-definitiva.use-case";
import { StatusVideo } from "../../src/modules/videos/domain/status-video";
import { Video } from "../../src/modules/videos/domain/video";
import { ProcessamentoDlqConsumidor } from "../../src/modules/videos/presentation/consumidores/processamento-dlq.consumidor";
import { UploadEventosConsumidor } from "../../src/modules/videos/presentation/consumidores/upload-eventos.consumidor";
import { VideoEventosConsumidor } from "../../src/modules/videos/presentation/consumidores/video-eventos.consumidor";
import { ArmazenamentoFalso, CacheEmMemoria, VideosEmMemoriaRepositorio } from "./videos-em-memoria";

/** Ids dos exemplos de `contratos/exemplos` (usuário e vídeo de todos os eventos). */
export const USUARIO_EXEMPLO = "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f";
export const VIDEO_EXEMPLO = "7d9e4b2c-1f3a-4e5b-8c6d-2b3c4d5e6f70";

/** Exemplo do contrato (cópia nova a cada chamada, para o teste poder alterar). */
export const exemplo = <T = any>(nome: string): T =>
	JSON.parse(readFileSync(join(__dirname, "..", "..", "contratos", "exemplos", nome), "utf8")) as T;

/** Os três consumidores com os casos de uso reais e banco, bucket e cache em memória. */
export function criarConsumidores() {
	const repositorio = new VideosEmMemoriaRepositorio();
	const armazenamento = new ArmazenamentoFalso();
	const cache = new CacheEmMemoria();
	return {
		repositorio,
		armazenamento,
		cache,
		uploads: new UploadEventosConsumidor(new AplicarEventoUploadUseCase(repositorio, armazenamento, cache)),
		eventos: new VideoEventosConsumidor(
			new AplicarEventoProcessamentoUseCase(repositorio, armazenamento, cache),
			new ExcluirDadosUsuarioUseCase(repositorio, armazenamento, cache),
		),
		dlq: new ProcessamentoDlqConsumidor(new TratarFalhaDefinitivaUseCase(repositorio, cache)),
		/** Grava o vídeo dos exemplos no status pedido. */
		videoDoExemplo(status: StatusVideo, ajustes: Parameters<VideosEmMemoriaRepositorio["colocar"]>[1] = {}): Video {
			const base = Video.criar({
				usuario: { id: USUARIO_EXEMPLO, email: "maria@exemplo.com", nome: "Maria Souza" },
				nomeArquivo: "férias na praia.mp4",
				extensao: "mp4",
				contentType: "video/mp4",
				tamanhoBytes: 1048576,
				correlacaoId: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f",
			});
			return repositorio.colocar(base, { id: VIDEO_EXEMPLO, status, ...ajustes });
		},
		status(): StatusVideo | undefined {
			return repositorio.linhas.get(VIDEO_EXEMPLO)?.status;
		},
	};
}
