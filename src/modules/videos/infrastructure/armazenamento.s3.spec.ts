import {
	DeleteObjectCommand,
	DeleteObjectsCommand,
	HeadObjectCommand,
	ListObjectsV2Command,
	NotFound,
	S3Client,
	S3ServiceException,
} from "@aws-sdk/client-s3";
import { ArmazenamentoS3, contentDispositionZip } from "./armazenamento.s3";

const BUCKET = "hck-fiapx-videos-local-000000000000";

function criar() {
	const s3 = new S3Client({
		region: "us-east-1",
		endpoint: "http://localhost:4566",
		forcePathStyle: true,
		credentials: { accessKeyId: "test", secretAccessKey: "test" },
	});
	const send = jest.spyOn(s3, "send");
	return { armazenamento: new ArmazenamentoS3(s3, BUCKET), send };
}

const politica = (campos: Record<string, string>) =>
	JSON.parse(Buffer.from(campos.Policy, "base64").toString("utf8")) as { conditions: unknown[]; expiration: string };

describe("ArmazenamentoS3", () => {
	it("sem bucket configurado não sobe", () => {
		expect(() => new ArmazenamentoS3(new S3Client({}), undefined)).toThrow("S3_BUCKET_VIDEOS não definido");
	});

	describe("criarUpload", () => {
		it("key, Content-Type e metadata como igualdade exata na policy, tamanho limitado e validade de 15 min", async () => {
			const { armazenamento } = criar();
			const antes = Date.now();

			const { url, campos } = await armazenamento.criarUpload({
				chave: "uploads/u/v.mp4",
				tamanhoMaximo: 1024,
				contentType: "video/mp4",
				metadata: { email: "maria@exemplo.com", "nome-arquivo": "a%20b.mp4" },
			});

			expect(url).toBe(`http://localhost:4566/${BUCKET}`);
			expect(campos).toMatchObject({
				key: "uploads/u/v.mp4",
				"Content-Type": "video/mp4",
				"x-amz-meta-email": "maria@exemplo.com",
				"x-amz-meta-nome-arquivo": "a%20b.mp4",
			});
			const { conditions, expiration } = politica(campos);
			expect(conditions).toEqual(
				expect.arrayContaining([
					["content-length-range", 1, 1024],
					{ key: "uploads/u/v.mp4" },
					{ "Content-Type": "video/mp4" },
					{ "x-amz-meta-email": "maria@exemplo.com" },
					{ "x-amz-meta-nome-arquivo": "a%20b.mp4" },
				]),
			);
			expect(JSON.stringify(conditions)).not.toContain("starts-with");
			const validade = Date.parse(expiration) - antes;
			expect(validade).toBeGreaterThan(899_000);
			expect(validade).toBeLessThanOrEqual(901_000);
		});
	});

	describe("gerarDownload", () => {
		it("URL de GET do zip, 5 min, com Content-Disposition seguro", async () => {
			const { armazenamento } = criar();
			const agora = new Date("2026-12-16T12:00:00Z");

			const { url, expiraEm } = await armazenamento.gerarDownload("zips/u/v.zip", 'Férias "2025".MOV', agora);

			const params = new URL(url).searchParams;
			expect(url).toContain(`/${BUCKET}/zips/u/v.zip`);
			expect(params.get("X-Amz-Expires")).toBe("300");
			expect(params.get("response-content-disposition")).toBe(contentDispositionZip('Férias "2025".MOV'));
			expect(expiraEm).toBe("2026-12-16T12:05:00.000Z");
		});
	});

	describe("contentDispositionZip", () => {
		it.each([
			["aula.mp4", `attachment; filename="aula-frames.zip"; filename*=UTF-8''aula-frames.zip`],
			['Férias "2025".MOV', `attachment; filename="Ferias _2025_-frames.zip"; filename*=UTF-8''F%C3%A9rias%20%222025%22-frames.zip`],
			[
				"../../etc/passwd.mp4",
				`attachment; filename=".._.._etc_passwd-frames.zip"; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd-frames.zip`,
			],
			["it's (1)*.mkv", `attachment; filename="it_s _1__-frames.zip"; filename*=UTF-8''it%27s%20%281%29%2A-frames.zip`],
			["semextensao", `attachment; filename="semextensao-frames.zip"; filename*=UTF-8''semextensao-frames.zip`],
		])("%s", (nome, esperado) => {
			expect(contentDispositionZip(nome)).toBe(esperado);
		});
	});

	describe("existe", () => {
		it("HeadObject ok → true", async () => {
			const { armazenamento, send } = criar();
			send.mockResolvedValueOnce({} as never);

			await expect(armazenamento.existe("uploads/u/v.mp4")).resolves.toBe(true);
			expect((send.mock.calls[0][0] as HeadObjectCommand).input).toEqual({ Bucket: BUCKET, Key: "uploads/u/v.mp4" });
		});

		it("404 → false", async () => {
			const { armazenamento, send } = criar();
			send.mockRejectedValueOnce(new NotFound({ message: "nao", $metadata: { httpStatusCode: 404 } }) as never);

			await expect(armazenamento.existe("x")).resolves.toBe(false);
		});

		it("outro erro (403, rede) sobe", async () => {
			const { armazenamento, send } = criar();
			const erro = new S3ServiceException({ name: "AccessDenied", $fault: "client", $metadata: { httpStatusCode: 403 } });
			send.mockRejectedValueOnce(erro as never);

			await expect(armazenamento.existe("x")).rejects.toBe(erro);
		});
	});

	it("apagar → DeleteObject da chave", async () => {
		const { armazenamento, send } = criar();
		send.mockResolvedValueOnce({} as never);

		await armazenamento.apagar("zips/u/v.zip");

		const comando = send.mock.calls[0][0] as DeleteObjectCommand;
		expect(comando).toBeInstanceOf(DeleteObjectCommand);
		expect(comando.input).toEqual({ Bucket: BUCKET, Key: "zips/u/v.zip" });
	});

	it("apagarPrefixo percorre todas as páginas e apaga em lote; página vazia não chama DeleteObjects", async () => {
		const { armazenamento, send } = criar();
		send
			.mockResolvedValueOnce({
				Contents: [{ Key: "uploads/u/a.mp4" }, { Key: "uploads/u/b.mp4" }],
				IsTruncated: true,
				NextContinuationToken: "t2",
			} as never)
			.mockResolvedValueOnce({} as never)
			.mockResolvedValueOnce({ Contents: [{ Key: "uploads/u/c.mp4" }], IsTruncated: false } as never)
			.mockResolvedValueOnce({} as never);

		await armazenamento.apagarPrefixo("uploads/u/");

		const comandos = send.mock.calls.map(([c]) => c);
		expect(comandos.map((c) => c.constructor)).toEqual([
			ListObjectsV2Command,
			DeleteObjectsCommand,
			ListObjectsV2Command,
			DeleteObjectsCommand,
		]);
		expect((comandos[2] as ListObjectsV2Command).input.ContinuationToken).toBe("t2");
		expect((comandos[1] as DeleteObjectsCommand).input.Delete!.Objects).toEqual([
			{ Key: "uploads/u/a.mp4" },
			{ Key: "uploads/u/b.mp4" },
		]);

		send.mockReset();
		send.mockResolvedValueOnce({ IsTruncated: false } as never);
		await armazenamento.apagarPrefixo("zips/vazio/");
		expect(send).toHaveBeenCalledTimes(1);
	});
});
