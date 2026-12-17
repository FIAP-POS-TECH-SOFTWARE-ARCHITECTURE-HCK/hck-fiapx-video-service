import { criarEnvelope, type EnvelopeEvento } from "./envelope";
import type { PublicadorEventos } from "./publicador-eventos.port";
import { RelayOutbox } from "./relay-outbox";
import type { PrismaService } from "../../common/prisma/prisma.service";

type Linha = { id: string; corpo: EnvelopeEvento; publicadoEm: Date | null };

/** Banco falso com a mesma semântica que o relay usa: pendentes em ordem, marcação por id. */
function bancoFalso(linhas: Linha[]) {
	const tx = {
		$queryRaw: jest.fn(async () => linhas.filter((l) => !l.publicadoEm).map(({ id, corpo }) => ({ id, corpo }))),
		outboxEvento: {
			updateMany: jest.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: { publicadoEm: Date } }) => {
				for (const l of linhas) if (where.id.in.includes(l.id)) l.publicadoEm = data.publicadoEm;
				return { count: where.id.in.length };
			}),
		},
	};
	const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<number>) => fn(tx)) };
	return { prisma: prisma as unknown as PrismaService, tx };
}

const linha = (id: string): Linha => ({
	id,
	corpo: criarEnvelope("UsuarioExcluido", { usuarioId: id }, "auth", "c"),
	publicadoEm: null,
});

describe("RelayOutbox", () => {
	afterEach(() => jest.useRealTimers());

	it("publica os pendentes em ordem e marca publicadoEm", async () => {
		const linhas = [linha("a"), linha("b")];
		const { prisma } = bancoFalso(linhas);
		const publicados: string[] = [];
		const publicador: PublicadorEventos = { publicar: async (e) => void publicados.push(e.payload.usuarioId as string) };

		const quantidade = await new RelayOutbox(prisma, publicador).publicarPendentes();

		expect(quantidade).toBe(2);
		expect(publicados).toEqual(["a", "b"]);
		expect(linhas.every((l) => l.publicadoEm instanceof Date)).toBe(true);
	});

	it("com o SNS fora do ar para no primeiro erro, marca só o que saiu e mantém o resto pendente", async () => {
		const linhas = [linha("a"), linha("b"), linha("c")];
		const { prisma } = bancoFalso(linhas);
		const publicar = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("SNS fora do ar"));

		const quantidade = await new RelayOutbox(prisma, { publicar }).publicarPendentes();

		expect(quantidade).toBe(1);
		expect(publicar).toHaveBeenCalledTimes(2);
		expect(linhas.map((l) => l.publicadoEm !== null)).toEqual([true, false, false]);
	});

	it("sem nada publicado não atualiza o banco", async () => {
		const { prisma, tx } = bancoFalso([linha("a")]);

		await new RelayOutbox(prisma, { publicar: jest.fn().mockRejectedValue(new Error("x")) }).publicarPendentes();

		expect(tx.outboxEvento.updateMany).not.toHaveBeenCalled();
	});

	it("reserva no máximo 50 por lote com SKIP LOCKED (várias réplicas)", async () => {
		const { prisma, tx } = bancoFalso([]);

		await new RelayOutbox(prisma, { publicar: jest.fn() }).publicarPendentes();

		const [partes, lote] = tx.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, number];
		expect(partes.join("?")).toMatch(/FOR UPDATE SKIP LOCKED/);
		expect(lote).toBe(50);
	});

	it("roda a cada OUTBOX_INTERVALO_MS (padrão 2000) depois da subida e para no desligamento", async () => {
		jest.useFakeTimers();
		const { prisma } = bancoFalso([]);
		const relay = new RelayOutbox(prisma, { publicar: jest.fn() });
		const publicarPendentes = jest.spyOn(relay, "publicarPendentes");

		relay.onApplicationBootstrap();
		await jest.advanceTimersByTimeAsync(4_100);
		expect(publicarPendentes).toHaveBeenCalledTimes(2);

		await relay.onModuleDestroy();
		await jest.advanceTimersByTimeAsync(10_000);
		expect(publicarPendentes).toHaveBeenCalledTimes(2);
	});

	it("não sobrepõe execuções e não derruba o timer quando o banco falha", async () => {
		jest.useFakeTimers();
		const { prisma } = bancoFalso([]);
		const relay = new RelayOutbox(prisma, { publicar: jest.fn() });
		let liberar!: () => void;
		const publicarPendentes = jest
			.spyOn(relay, "publicarPendentes")
			.mockImplementationOnce(() => new Promise<number>((r) => (liberar = () => r(0))))
			.mockRejectedValueOnce(new Error("banco fora"))
			.mockResolvedValue(0);

		relay.onApplicationBootstrap();
		await jest.advanceTimersByTimeAsync(6_000);
		expect(publicarPendentes).toHaveBeenCalledTimes(1);

		liberar();
		await jest.advanceTimersByTimeAsync(4_000);
		expect(publicarPendentes).toHaveBeenCalledTimes(3);
		await relay.onModuleDestroy();
	});
});
