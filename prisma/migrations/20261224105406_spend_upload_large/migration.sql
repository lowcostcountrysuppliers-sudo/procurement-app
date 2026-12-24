-- Uploads that were never saved are stored differently now; their files can simply be uploaded again.
DELETE FROM "SpendImport" WHERE "status" = 'CHECKING';

-- AlterTable
ALTER TABLE "SpendImport" DROP COLUMN "sheet",
ADD COLUMN     "data" BYTEA,
ADD COLUMN     "file" BYTEA,
ADD COLUMN     "headKey" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "sheetName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "sheets" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "SpendLayout" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "headKey" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpendLayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SpendLayout_tenantId_headKey_key" ON "SpendLayout"("tenantId", "headKey");

-- AddForeignKey
ALTER TABLE "SpendLayout" ADD CONSTRAINT "SpendLayout_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
