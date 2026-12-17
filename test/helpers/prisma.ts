import { execSync } from "node:child_process";
import { join } from "node:path";

/** Aplica as migrations do Prisma no banco de DATABASE_URL (Postgres do Testcontainers). */
export function aplicarMigrations(): void {
	execSync("npx prisma migrate deploy", { cwd: join(__dirname, "..", ".."), env: process.env, stdio: "pipe" });
}
