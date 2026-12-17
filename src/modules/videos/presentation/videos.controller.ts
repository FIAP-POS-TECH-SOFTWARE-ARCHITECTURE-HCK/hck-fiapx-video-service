import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from "@nestjs/common";
import { JwtGuard, UsuarioAtual, type UsuarioAutenticado } from "../../../common/auth/jwt.guard";
import { obterCorrelacaoId } from "../../../common/logging/correlacao";
import { ConsultarVideoUseCase } from "../application/consultar-video.use-case";
import { ExcluirVideoUseCase } from "../application/excluir-video.use-case";
import { GerarLinkDownloadUseCase } from "../application/gerar-link-download.use-case";
import { ListarVideosUseCase } from "../application/listar-videos.use-case";
import type { LinkDownload } from "../application/portas";
import { RegistrarVideoUseCase, type VideoRegistrado } from "../application/registrar-video.use-case";
import type { PaginaVideos, VideoDetalhe } from "../application/representacao";
import { ListarVideosDto } from "./dto/listar-videos.dto";
import { RegistrarVideoDto } from "./dto/registrar-video.dto";
import { IdVideoPipe } from "./id-video.pipe";

/** Todas as rotas exigem o token e trabalham só com os vídeos do usuário dele. */
@Controller("videos")
@UseGuards(JwtGuard)
export class VideosController {
	constructor(
		private readonly registrarVideo: RegistrarVideoUseCase,
		private readonly listarVideos: ListarVideosUseCase,
		private readonly consultarVideo: ConsultarVideoUseCase,
		private readonly gerarLinkDownload: GerarLinkDownloadUseCase,
		private readonly excluirVideo: ExcluirVideoUseCase,
	) {}

	@Post()
	@HttpCode(HttpStatus.CREATED)
	registrar(@UsuarioAtual() usuario: UsuarioAutenticado, @Body() dto: RegistrarVideoDto): Promise<VideoRegistrado> {
		return this.registrarVideo.executar({ ...dto, usuario, correlacaoId: obterCorrelacaoId() });
	}

	@Get()
	listar(@UsuarioAtual() usuario: UsuarioAutenticado, @Query() query: ListarVideosDto): Promise<PaginaVideos> {
		return this.listarVideos.executar(usuario.id, query.pagina, query.tamanho);
	}

	@Get(":id")
	consultar(@UsuarioAtual() usuario: UsuarioAutenticado, @Param("id", IdVideoPipe) id: string): Promise<VideoDetalhe> {
		return this.consultarVideo.executar(usuario.id, id);
	}

	@Get(":id/download")
	download(@UsuarioAtual() usuario: UsuarioAutenticado, @Param("id", IdVideoPipe) id: string): Promise<LinkDownload> {
		return this.gerarLinkDownload.executar(usuario.id, id);
	}

	@Delete(":id")
	@HttpCode(HttpStatus.NO_CONTENT)
	excluir(@UsuarioAtual() usuario: UsuarioAutenticado, @Param("id", IdVideoPipe) id: string): Promise<void> {
		return this.excluirVideo.executar(usuario.id, id);
	}
}
