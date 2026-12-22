-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ContractStatus" ADD VALUE 'AGREED';
ALTER TYPE "ContractStatus" ADD VALUE 'SIGNING';

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "agreedVersionNo" INTEGER,
ADD COLUMN     "buyerAgreedAt" TIMESTAMP(3),
ADD COLUMN     "buyerAgreedById" TEXT,
ADD COLUMN     "incoterm" TEXT,
ADD COLUMN     "incotermPlace" TEXT,
ADD COLUMN     "paymentTermId" TEXT,
ADD COLUMN     "renewalDecidedAt" TIMESTAMP(3),
ADD COLUMN     "renewalDecidedById" TEXT,
ADD COLUMN     "renewalDecision" TEXT,
ADD COLUMN     "renewalNote" TEXT,
ADD COLUMN     "supplierAgreedAt" TIMESTAMP(3),
ADD COLUMN     "supplierAgreedBy" TEXT,
ADD COLUMN     "templateId" TEXT,
ADD COLUMN     "terms" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "ContractShare" ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'tracked';

-- AlterTable
ALTER TABLE "ContractTemplate" ADD COLUMN     "terms" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "ContractItem" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "itemCode" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'pcs',
    "price" DECIMAL(18,4) NOT NULL,
    "currencyCode" TEXT,
    "minQty" DECIMAL(18,3),
    "leadTimeDays" INTEGER,
    "validUntil" DATE,
    "notes" TEXT,

    CONSTRAINT "ContractItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractComment" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "byName" TEXT NOT NULL,
    "byUserId" TEXT,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractSigner" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "side" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "title" TEXT,
    "token" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "codeHash" TEXT,
    "codeExpires" TIMESTAMP(3),
    "codeTries" INTEGER NOT NULL DEFAULT 0,
    "signedAt" TIMESTAMP(3),
    "signatureKind" TEXT,
    "signatureText" TEXT,
    "signatureImage" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractSigner_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContractItem_contractId_idx" ON "ContractItem"("contractId");

-- CreateIndex
CREATE INDEX "ContractComment_contractId_idx" ON "ContractComment"("contractId");

-- CreateIndex
CREATE UNIQUE INDEX "ContractSigner_token_key" ON "ContractSigner"("token");

-- CreateIndex
CREATE INDEX "ContractSigner_contractId_idx" ON "ContractSigner"("contractId");

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ContractTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_paymentTermId_fkey" FOREIGN KEY ("paymentTermId") REFERENCES "PaymentTerm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractItem" ADD CONSTRAINT "ContractItem_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractComment" ADD CONSTRAINT "ContractComment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractSigner" ADD CONSTRAINT "ContractSigner_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
