import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { criarClienteAws } from "../../src/common/aws/criar-cliente-aws";
import type { UploadPreAssinado } from "../../src/modules/videos/application/portas";
import { ArmazenamentoS3 } from "../../src/modules/videos/infrastructure/armazenamento.s3";
import { criarRecursosAws } from "../helpers/aws-recursos";
import { configurarAmbienteAws, iniciarMiniStack, type MiniStackIniciado } from "../helpers/ministack";

/** Envia o arquivo como o navegador faz: os campos devolvidos pela API e o arquivo por último. */
function enviar(upload: UploadPreAssinado, bytes: number, ajustes: Record<string, string> = {}): Promise<Response> {
	const formulario = new FormData();
	for (const [campo, valor] of Object.entries({ ...upload.campos, ...ajustes })) formulario.append(campo, valor);
	formulario.append("file", new Blob([Buffer.alloc(bytes, 1)], { type: "video/mp4" }), "video.mp4");
	return fetch(upload.url, { method: "POST", body: formulario });
}

describe("ArmazenamentoS3 no MiniStack", () => {
	let ministack: MiniStackIniciado;
	let s3: S3Client;
	let bucket: string;
	let armazenamento: ArmazenamentoS3;

	beforeAll(async () => {
		ministack = await iniciarMiniStack();
		configurarAmbienteAws(ministack.endpoint);
		({ bucket } = await criarRecursosAws());
		s3 = criarClienteAws(S3Client);
		armazenamento = new ArmazenamentoS3(s3, bucket);
	});

	afterAll(async () => {
		await ministack?.container.stop();
	});

	const novaChave = () => `uploads/${randomUUID()}/${randomUUID()}.mp4`;
	const pedido = (chave: string) => ({
		chave,
		tamanhoMaximo: 1024,
		contentType: "video/mp4",
		metadata: {
			"correlacao-id": "corr-1",
			"nome-arquivo": encodeURIComponent("Férias 2025.mp4"),
			email: "maria@exemplo.com",
			nome: encodeURIComponent("Maria Souza"),
		},
	});

	it("o POST com os campos devolvidos grava o objeto com a metadata do contrato", async () => {
		const chave = novaChave();
		const upload = await armazenamento.criarUpload(pedido(chave));

		const resposta = await enviar(upload, 10);

		expect(resposta.status).toBe(204);
		const objeto = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: chave }));
		expect(objeto.ContentLength).toBe(10);
		expect(objeto.Metadata).toEqual({
			"correlacao-id": "corr-1",
			"nome-arquivo": encodeURIComponent("Férias 2025.mp4"),
			email: "maria@exemplo.com",
			nome: encodeURIComponent("Maria Souza"),
		});
		await expect(armazenamento.existe(chave)).resolves.toBe(true);
	});

	it("arquivo acima do limite → 400 EntityTooLarge", async () => {
		const upload = await armazenamento.criarUpload(pedido(novaChave()));

		const resposta = await enviar(upload, 1025);

		expect(resposta.status).toBe(400);
		expect(await resposta.text()).toContain("EntityTooLarge");
	});

	it.each([
		["e-mail trocado (mandaria a notificação para outra pessoa)", { "x-amz-meta-email": "outra@exemplo.com" }],
		["chave trocada (gravaria no prefixo de outro usuário)", { key: `uploads/${randomUUID()}/${randomUUID()}.mp4` }],
		["Content-Type trocado", { "Content-Type": "text/html" }],
	])("formulário adulterado: %s → 403 e nada é gravado", async (_caso, ajustes) => {
		const chave = novaChave();
		const upload = await armazenamento.criarUpload(pedido(chave));

		const resposta = await enviar(upload, 10, ajustes);

		expect(resposta.status).toBe(403);
		await expect(armazenamento.existe(chave)).resolves.toBe(false);
		if ("key" in ajustes) await expect(armazenamento.existe(ajustes.key)).resolves.toBe(false);
	});

	it("o link de download baixa o zip com o nome do vídeo no Content-Disposition", async () => {
		const chaveZip = `zips/${randomUUID()}/${randomUUID()}.zip`;
		await s3.send(new PutObjectCommand({ Bucket: bucket, Key: chaveZip, Body: "PK-zip" }));

		const { url } = await armazenamento.gerarDownload(chaveZip, "Férias 2025.mp4");
		const resposta = await fetch(url);

		expect(resposta.status).toBe(200);
		expect(await resposta.text()).toBe("PK-zip");
		expect(resposta.headers.get("content-disposition")).toContain("filename*=UTF-8''F%C3%A9rias%202025-frames.zip");
	});

	it("apagarPrefixo remove tudo do usuário e só dele", async () => {
		const usuario = randomUUID();
		const outro = `uploads/${randomUUID()}/${randomUUID()}.mp4`;
		const chaves = Array.from({ length: 3 }, () => `uploads/${usuario}/${randomUUID()}.mp4`);
		for (const Key of [...chaves, outro]) await s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body: "x" }));

		await armazenamento.apagarPrefixo(`uploads/${usuario}/`);

		for (const chave of chaves) await expect(armazenamento.existe(chave)).resolves.toBe(false);
		await expect(armazenamento.existe(outro)).resolves.toBe(true);
		await armazenamento.apagar(outro);
		await expect(armazenamento.existe(outro)).resolves.toBe(false);
	});
});
