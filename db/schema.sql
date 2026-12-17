-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "StatusVideo" AS ENUM ('AGUARDANDO_UPLOAD', 'NA_FILA', 'PROCESSANDO', 'CONCLUIDO', 'FALHOU', 'EXPIRADO');

-- CreateTable
CREATE TABLE "Video" (
    "id" UUID NOT NULL,
    "usuarioId" UUID NOT NULL,
    "nomeArquivo" VARCHAR(255) NOT NULL,
    "extensao" VARCHAR(10) NOT NULL,
    "contentType" VARCHAR(255) NOT NULL,
    "tamanhoBytes" BIGINT NOT NULL,
    "status" "StatusVideo" NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "quantidadeFrames" INTEGER,
    "tamanhoZipBytes" BIGINT,
    "chaveZip" TEXT,
    "duracaoProcessamentoMs" INTEGER,
    "erroCodigo" TEXT,
    "erroMotivo" VARCHAR(500),
    "emailUsuario" TEXT NOT NULL,
    "nomeUsuario" TEXT NOT NULL,
    "correlacaoId" VARCHAR(128) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Video_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evento_processado" (
    "id" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evento_processado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_evento" (
    "id" UUID NOT NULL,
    "eventoId" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "corpo" JSONB NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publicadoEm" TIMESTAMP(3),

    CONSTRAINT "outbox_evento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Video_usuarioId_criadoEm_idx" ON "Video"("usuarioId", "criadoEm" DESC);

-- CreateIndex
CREATE INDEX "Video_status_criadoEm_idx" ON "Video"("status", "criadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_evento_eventoId_key" ON "outbox_evento"("eventoId");

-- CreateIndex
CREATE INDEX "outbox_evento_publicadoEm_criadoEm_idx" ON "outbox_evento"("publicadoEm", "criadoEm");

