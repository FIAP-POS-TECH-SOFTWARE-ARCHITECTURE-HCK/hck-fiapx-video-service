import { createConnection, createServer, type Server, type Socket } from "node:net";

/**
 * Proxy TCP local para simular a queda de um serviço: `derrubar()` fecha a porta (conexão recusada na hora,
 * sem requisição presa que chegue depois) e `religar()` volta a aceitar na mesma porta.
 */
export class ProxyTcp {
	private servidor?: Server;
	private readonly conexoes = new Set<Socket>();
	porta = 0;

	constructor(
		private readonly hostDestino: string,
		private readonly portaDestino: number,
	) {}

	get url(): string {
		return `http://127.0.0.1:${this.porta}`;
	}

	async religar(): Promise<void> {
		this.servidor = createServer((cliente) => {
			const destino = createConnection(this.portaDestino, this.hostDestino);
			for (const s of [cliente, destino]) {
				this.conexoes.add(s);
				s.on("close", () => this.conexoes.delete(s));
				s.on("error", () => s.destroy());
			}
			cliente.pipe(destino).pipe(cliente);
		});
		await new Promise<void>((resolve) => this.servidor!.listen(this.porta, "127.0.0.1", resolve));
		this.porta = (this.servidor.address() as { port: number }).port;
	}

	async derrubar(): Promise<void> {
		for (const s of this.conexoes) s.destroy();
		await new Promise<void>((resolve) => (this.servidor ? this.servidor.close(() => resolve()) : resolve()));
		this.servidor = undefined;
	}
}
