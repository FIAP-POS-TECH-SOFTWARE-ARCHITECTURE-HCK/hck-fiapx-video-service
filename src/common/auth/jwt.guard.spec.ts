import type { ExecutionContext } from "@nestjs/common";
import { generateKeyPairSync } from "node:crypto";
import { chaveVerificacaoTeste, emitirToken, ISSUER_TESTE, MARIA } from "../../../test/helpers/tokens";
import { ErroDominio } from "../errors/erro-dominio";
import { criarChaveRemota, JwtGuard, JWKS_URL_LOCAL, lerConfigJwt, type RequisicaoAutenticada } from "./jwt.guard";

const guard = new JwtGuard(chaveVerificacaoTeste, { issuer: ISSUER_TESTE });

function contexto(authorization?: string): { ctx: ExecutionContext; req: RequisicaoAutenticada } {
	const req = { headers: authorization ? { authorization } : {} } as RequisicaoAutenticada;
	const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
	return { ctx, req };
}

const agora = () => Math.floor(Date.now() / 1000);

describe("JwtGuard", () => {
	it("token válido → libera e põe o usuário na requisição", async () => {
		const { ctx, req } = contexto(`Bearer ${await emitirToken(MARIA)}`);

		await expect(guard.canActivate(ctx)).resolves.toBe(true);
		expect(req.usuario).toEqual(MARIA);
	});

	it("aceita token vencido há menos de 30 s (tolerância de relógio)", async () => {
		const { ctx } = contexto(`Bearer ${await emitirToken(MARIA, { exp: agora() - 20 })}`);

		await expect(guard.canActivate(ctx)).resolves.toBe(true);
	});

	it.each<[string, () => Promise<string | undefined>]>([
		["sem cabeçalho", async () => undefined],
		["esquema Basic", async () => "Basic abc"],
		["token lixo", async () => "Bearer lixo"],
		["issuer errado", async () => `Bearer ${await emitirToken(MARIA, { issuer: "http://outro" })}`],
		["audience errada", async () => `Bearer ${await emitirToken(MARIA, { audience: "outra-api" })}`],
		["vencido há mais de 30 s", async () => `Bearer ${await emitirToken(MARIA, { exp: agora() - 60 })}`],
		[
			"assinado por outra chave",
			async () => `Bearer ${await emitirToken(MARIA, { chave: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey })}`,
		],
		["sem sub", async () => `Bearer ${await emitirToken(MARIA, { semSub: true })}`],
		["sem e-mail (o e-mail de falha depende dele)", async () => `Bearer ${await emitirToken(MARIA, { semEmail: true })}`],
	])("%s → 401 NAO_AUTENTICADO", async (_caso, cabecalho) => {
		const erro = await guard.canActivate(contexto(await cabecalho()).ctx).catch((e: unknown) => e);

		expect(erro).toBeInstanceOf(ErroDominio);
		expect(erro).toMatchObject({ codigo: "NAO_AUTENTICADO", statusCode: 401 });
	});
});

describe("configuração do JWT", () => {
	const original = { ...process.env };
	afterEach(() => {
		process.env = { ...original };
	});

	it("issuer de JWT_ISSUER, com o do auth local como padrão", () => {
		delete process.env.JWT_ISSUER;
		expect(lerConfigJwt()).toEqual({ issuer: "http://localhost:3001/api/auth" });

		process.env.JWT_ISSUER = "https://gw.exemplo/api/auth";
		expect(lerConfigJwt()).toEqual({ issuer: "https://gw.exemplo/api/auth" });
	});

	it("JWKS remoto de JWKS_URL (padrão: o auth local)", () => {
		delete process.env.JWKS_URL;
		expect(JWKS_URL_LOCAL).toBe("http://localhost:3001/api/auth/.well-known/jwks.json");
		expect(typeof criarChaveRemota()).toBe("function");
		expect(typeof criarChaveRemota("http://hck-fiapx-auth-service/api/auth/.well-known/jwks.json")).toBe("function");
	});
});
