-- CreateEnum
CREATE TYPE "SavingStep" AS ENUM ('IDEA', 'IN_PROGRESS', 'AGREED', 'DONE', 'DROPPED');

-- CreateEnum
CREATE TYPE "SavingType" AS ENUM ('REDUCTION', 'AVOIDANCE', 'CASH');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "bundleSavingPct" DECIMAL(4,1) NOT NULL DEFAULT 5,
ADD COLUMN     "contractSavingPct" DECIMAL(4,1) NOT NULL DEFAULT 3;

-- CreateTable
CREATE TABLE "Saving" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "SavingType" NOT NULL DEFAULT 'REDUCTION',
    "step" "SavingStep" NOT NULL DEFAULT 'IDEA',
    "supplierId" TEXT,
    "categoryId" TEXT,
    "itemNo" TEXT,
    "currencyCode" CHAR(3) NOT NULL,
    "oldPrice" DECIMAL(18,4),
    "newPrice" DECIMAL(18,4),
    "yearlyQty" DECIMAL(18,4),
    "expected" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "achieved" DECIMAL(18,2),
    "startsOn" DATE,
    "sourceKey" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Saving_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavingFile" (
    "id" TEXT NOT NULL,
    "savingId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavingFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavingTarget" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currencyCode" CHAR(3) NOT NULL,

    CONSTRAINT "SavingTarget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Saving_tenantId_ownerId_idx" ON "Saving"("tenantId", "ownerId");

-- CreateIndex
CREATE INDEX "SavingFile_savingId_idx" ON "SavingFile"("savingId");

-- CreateIndex
CREATE INDEX "SavingTarget_tenantId_year_idx" ON "SavingTarget"("tenantId", "year");

-- CreateIndex
CREATE UNIQUE INDEX "SavingTarget_userId_year_key" ON "SavingTarget"("userId", "year");

-- AddForeignKey
ALTER TABLE "Saving" ADD CONSTRAINT "Saving_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Saving" ADD CONSTRAINT "Saving_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Saving" ADD CONSTRAINT "Saving_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Saving" ADD CONSTRAINT "Saving_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Saving" ADD CONSTRAINT "Saving_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavingFile" ADD CONSTRAINT "SavingFile_savingId_fkey" FOREIGN KEY ("savingId") REFERENCES "Saving"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavingTarget" ADD CONSTRAINT "SavingTarget_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavingTarget" ADD CONSTRAINT "SavingTarget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

