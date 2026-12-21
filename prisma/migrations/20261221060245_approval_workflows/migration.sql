-- CreateEnum
CREATE TYPE "ApprovalDocType" AS ENUM ('PURCHASE_ORDER', 'CONTRACT', 'EXPENSE');

-- CreateEnum
CREATE TYPE "ApproverType" AS ENUM ('ROLE', 'USER');

-- CreateEnum
CREATE TYPE "ApprovalMode" AS ENUM ('ANY', 'ALL');

-- CreateEnum
CREATE TYPE "ApprovalTaskStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SKIPPED');

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "departmentId" TEXT;

-- CreateTable
CREATE TABLE "ApprovalRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "docType" "ApprovalDocType" NOT NULL DEFAULT 'PURCHASE_ORDER',
    "name" TEXT NOT NULL,
    "minAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "maxAmount" DECIMAL(18,2),
    "categoryId" TEXT,
    "departmentId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalRuleStep" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "stepNo" INTEGER NOT NULL,
    "approverType" "ApproverType" NOT NULL,
    "roleId" TEXT,
    "userId" TEXT,
    "mode" "ApprovalMode" NOT NULL DEFAULT 'ANY',

    CONSTRAINT "ApprovalRuleStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalTask" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "docType" "ApprovalDocType" NOT NULL,
    "docId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "stepNo" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "roleId" TEXT,
    "userId" TEXT,
    "status" "ApprovalTaskStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalRule_companyId_docType_idx" ON "ApprovalRule"("companyId", "docType");

-- CreateIndex
CREATE INDEX "ApprovalRuleStep_ruleId_idx" ON "ApprovalRuleStep"("ruleId");

-- CreateIndex
CREATE INDEX "ApprovalTask_tenantId_status_idx" ON "ApprovalTask"("tenantId", "status");

-- CreateIndex
CREATE INDEX "ApprovalTask_docType_docId_round_idx" ON "ApprovalTask"("docType", "docId", "round");

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRuleStep" ADD CONSTRAINT "ApprovalRuleStep_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "ApprovalRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
