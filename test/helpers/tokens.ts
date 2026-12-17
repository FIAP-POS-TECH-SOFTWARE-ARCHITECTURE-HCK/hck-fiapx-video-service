import { createLocalJWKSet, type JWK, SignJWT } from "jose";
import { generateKeyPairSync, type KeyObject } from "node:crypto";

export const ISSUER_TESTE = "http://localhost:3001/api/auth";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwkPublico = { ...publicKey.export({ format: "jwk" }), kid: "chave-teste", alg: "RS256", use: "sig" } as JWK;

/** JWKS com a chave pública de teste: substitui o JWKS remoto do auth-service. */
export const chaveVerificacaoTeste = createLocalJWKSet({ keys: [jwkPublico] });

export type UsuarioTeste = { id: string; email: string; nome: string };

export const MARIA: UsuarioTeste = { id: "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f", email: "maria@exemplo.com", nome: "Maria Souza" };
export const JOAO: UsuarioTeste = { id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", email: "joao@exemplo.com", nome: "João Lima" };

export type AjustesToken = {
	issuer?: string;
	audience?: string;
	exp?: number;
	chave?: KeyObject;
	semSub?: boolean;
	semEmail?: boolean;
};

/** Emite um JWT como o do auth-service (RS256, iss/aud do contrato, sub, email, nome). */
export function emitirToken(usuario: UsuarioTeste = MARIA, ajustes: AjustesToken = {}): Promise<string> {
	const agora = Math.floor(Date.now() / 1000);
	const jwt = new SignJWT(ajustes.semEmail ? { nome: usuario.nome } : { email: usuario.email, nome: usuario.nome })
		.setProtectedHeader({ alg: "RS256", kid: "chave-teste" })
		.setIssuer(ajustes.issuer ?? ISSUER_TESTE)
		.setAudience(ajustes.audience ?? "fiapx-api")
		.setIssuedAt(agora - 10)
		.setExpirationTime(ajustes.exp ?? agora + 3600);
	if (!ajustes.semSub) jwt.setSubject(usuario.id);
	return jwt.sign(ajustes.chave ?? privateKey);
}
