-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "msDomain" TEXT,
ADD COLUMN     "msPasswordsOff" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "msSignIn" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "msTenantId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "msObjectId" TEXT;

-- CreateTable
CREATE TABLE "TeamsChannel" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "events" TEXT[],
    "showAmounts" BOOLEAN NOT NULL DEFAULT false,
    "failedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamsChannel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamsChannel_companyId_idx" ON "TeamsChannel"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "User_tenantId_msObjectId_key" ON "User"("tenantId", "msObjectId");

-- AddForeignKey
ALTER TABLE "TeamsChannel" ADD CONSTRAINT "TeamsChannel_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamsChannel" ADD CONSTRAINT "TeamsChannel_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

