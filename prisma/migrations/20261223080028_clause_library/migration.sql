-- AlterTable
ALTER TABLE "ContractTemplate" ADD COLUMN     "clauseIds" JSONB,
ADD COLUMN     "intro" TEXT;

-- CreateTable
CREATE TABLE "ContractClause" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "terms" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractClause_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractClauseReview" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "comment" TEXT,
    "byName" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractClauseReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContractClause_tenantId_idx" ON "ContractClause"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ContractClauseReview_contractId_title_key" ON "ContractClauseReview"("contractId", "title");

-- AddForeignKey
ALTER TABLE "ContractClause" ADD CONSTRAINT "ContractClause_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractClauseReview" ADD CONSTRAINT "ContractClauseReview_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
