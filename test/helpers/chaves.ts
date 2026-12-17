import { generateKeyPairSync } from "node:crypto";

let pem: string | undefined;

/** Chave RSA 2048 em PEM PKCS8 para testes (gerada uma vez por processo). */
export function pemDeTeste(): string {
	pem ??= generateKeyPairSync("rsa", {
		modulusLength: 2048,
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
		publicKeyEncoding: { type: "spki", format: "pem" },
	}).privateKey;
	return pem;
}

export const ISSUER_TESTE = "http://localhost:3001/api/auth";
