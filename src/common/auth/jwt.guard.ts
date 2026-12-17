import { CanActivate, createParamDecorator, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { ErroDominio } from "../errors/erro-dominio";

/** Chave de verificação: JWKS remoto do auth-service (`JWKS_URL`), com cache do próprio `jose`. Nos testes, JWKS local. */
export const CHAVE_VERIFICACAO_JWT = Symbol("ChaveVerificacaoJwt");
export const CONFIG_JWT = Symbol("ConfigJwt");

export const AUDIENCIA_JWT = "fiapx-api";
export const ISSUER_LOCAL = "http://localhost:3001/api/auth";
export const JWKS_URL_LOCAL = `${ISSUER_LOCAL}/.well-known/jwks.json`;

export type ConfigJwt = { issuer: string };
export const lerConfigJwt = (): ConfigJwt => ({ issuer: process.env.JWT_ISSUER || ISSUER_LOCAL });
export const criarChaveRemota = (url = process.env.JWKS_URL || JWKS_URL_LOCAL): JWTVerifyGetKey => createRemoteJWKSet(new URL(url));

export type UsuarioAutenticado = { id: string; email: string; nome: string };
export type RequisicaoAutenticada = { headers: Record<string, string | string[] | undefined>; usuario?: UsuarioAutenticado };

const TOLERANCIA_RELOGIO_SEGUNDOS = 30;
const naoAutenticado = () => new ErroDominio("NAO_AUTENTICADO", "Token ausente ou inválido", 401);

/** Exige `Authorization: Bearer <JWT RS256>` com iss, aud, exp, sub, email e nome do token do auth-service e põe o usuário em `req.usuario`. */
@Injectable()
export class JwtGuard implements CanActivate {
	constructor(
		@Inject(CHAVE_VERIFICACAO_JWT) private readonly chave: JWTVerifyGetKey,
		@Inject(CONFIG_JWT) private readonly config: ConfigJwt,
	) {}

	async canActivate(contexto: ExecutionContext): Promise<boolean> {
		const req = contexto.switchToHttp().getRequest<RequisicaoAutenticada>();
		const [esquema, token] = String(req.headers.authorization ?? "").split(" ");
		if (esquema !== "Bearer" || !token) throw naoAutenticado();
		try {
			const { payload } = await jwtVerify(token, this.chave, {
				issuer: this.config.issuer,
				audience: AUDIENCIA_JWT,
				algorithms: ["RS256"],
				clockTolerance: TOLERANCIA_RELOGIO_SEGUNDOS,
				requiredClaims: ["sub", "exp", "email", "nome"],
			});
			req.usuario = { id: payload.sub!, email: String(payload.email), nome: String(payload.nome) };
			return true;
		} catch {
			throw naoAutenticado();
		}
	}
}

/** Usuário do token validado pelo JwtGuard. */
export const UsuarioAtual = createParamDecorator(
	(_dado: unknown, contexto: ExecutionContext): UsuarioAutenticado =>
		contexto.switchToHttp().getRequest<RequisicaoAutenticada>().usuario!,
);
