import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from "@nestjs/common";
import {
	ApiBearerAuth,
	ApiConflictResponse,
	ApiCreatedResponse,
	ApiNoContentResponse,
	ApiNotFoundResponse,
	ApiOkResponse,
	ApiOperation,
	ApiParam,
	ApiTags,
	ApiUnauthorizedResponse,
	ApiBadRequestResponse,
} from "@nestjs/swagger";
import { JwtGuard, UsuarioAtual, type UsuarioAutenticado } from "../../../common/auth/jwt.guard";
import { obterCorrelacaoId } from "../../../common/logging/correlacao";
import { ErroResposta } from "../../../common/openapi/openapi";
import { ConsultarVideoUseCase } from "../application/consultar-video.use-case";
import { ExcluirVideoUseCase } from "../application/excluir-video.use-case";
import { GerarLinkDownloadUseCase } from "../application/gerar-link-download.use-case";
import { ListarVideosUseCase } from "../application/listar-videos.use-case";
import type { LinkDownload } from "../application/portas";
import { RegistrarVideoUseCase, type VideoRegistrado } from "../application/registrar-video.use-case";
import type { PaginaVideos, VideoDetalhe } from "../application/representacao";
import { ListarVideosDto } from "./dto/listar-videos.dto";
import { RegistrarVideoDto } from "./dto/registrar-video.dto";
import { LinkDownloadResposta, PaginaVideosResposta, VideoDetalheResposta, VideoRegistradoResposta } from "./dto/respostas.dto";
import { IdVideoPipe } from "./id-video.pipe";

/** Todas as rotas exigem o token e trabalham só com os vídeos do usuário dele. */
@ApiTags("videos")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "Token ausente, inválido ou expirado", type: ErroResposta })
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
	@ApiOperation({ summary: "Registra o vídeo e devolve o POST pré-assinado para o upload direto no S3" })
	@ApiCreatedResponse({ type: VideoRegistradoResposta })
	@ApiBadRequestResponse({
		description: "EXTENSAO_NAO_SUPORTADA, TAMANHO_EXCEDIDO, CONTENT_TYPE_INVALIDO ou DADOS_INVALIDOS",
		type: ErroResposta,
	})
	@HttpCode(HttpStatus.CREATED)
	registrar(@UsuarioAtual() usuario: UsuarioAutenticado, @Body() dto: RegistrarVideoDto): Promise<VideoRegistrado> {
		return this.registrarVideo.executar({ ...dto, usuario, correlacaoId: obterCorrelacaoId() });
	}

	@Get()
	@ApiOperation({ summary: "Lista os vídeos do usuário do token, mais novos primeiro" })
	@ApiOkResponse({ type: PaginaVideosResposta })
	listar(@UsuarioAtual() usuario: UsuarioAutenticado, @Query() query: ListarVideosDto): Promise<PaginaVideos> {
		return this.listarVideos.executar(usuario.id, query.pagina, query.tamanho);
	}

	@Get(":id")
	@ApiOperation({ summary: "Detalhe de um vídeo do usuário" })
	@ApiParam({ name: "id", format: "uuid" })
	@ApiOkResponse({ type: VideoDetalheResposta })
	@ApiNotFoundResponse({ description: "VIDEO_NAO_ENCONTRADO (também para vídeo de outro usuário)", type: ErroResposta })
	consultar(@UsuarioAtual() usuario: UsuarioAutenticado, @Param("id", IdVideoPipe) id: string): Promise<VideoDetalhe> {
		return this.consultarVideo.executar(usuario.id, id);
	}

	@Get(":id/download")
	@ApiOperation({ summary: "Link de download do zip (GET pré-assinado de 5 minutos)" })
	@ApiParam({ name: "id", format: "uuid" })
	@ApiOkResponse({ type: LinkDownloadResposta })
	@ApiNotFoundResponse({ description: "VIDEO_NAO_ENCONTRADO", type: ErroResposta })
	@ApiConflictResponse({ description: "VIDEO_NAO_CONCLUIDO", type: ErroResposta })
	download(@UsuarioAtual() usuario: UsuarioAutenticado, @Param("id", IdVideoPipe) id: string): Promise<LinkDownload> {
		return this.gerarLinkDownload.executar(usuario.id, id);
	}

	@Delete(":id")
	@ApiOperation({ summary: "Exclui o vídeo, o original e o zip" })
	@ApiParam({ name: "id", format: "uuid" })
	@ApiNoContentResponse({ description: "Excluído" })
	@ApiNotFoundResponse({ description: "VIDEO_NAO_ENCONTRADO", type: ErroResposta })
	@ApiConflictResponse({ description: "VIDEO_EM_PROCESSAMENTO", type: ErroResposta })
	@HttpCode(HttpStatus.NO_CONTENT)
	excluir(@UsuarioAtual() usuario: UsuarioAutenticado, @Param("id", IdVideoPipe) id: string): Promise<void> {
		return this.excluirVideo.executar(usuario.id, id);
	}
}
