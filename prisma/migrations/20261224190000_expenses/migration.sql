-- CreateEnum
CREATE TYPE "ExpensePayMode" AS ENUM ('MONTHLY', 'WEEKLY', 'DAYS');

-- CreateEnum
CREATE TYPE "ExpenseLimitPer" AS ENUM ('EXPENSE', 'NIGHT', 'DAY', 'PERSON');

-- CreateEnum
CREATE TYPE "ExpensePaidWith" AS ENUM ('OWN', 'CARD', 'COMPANY');

-- CreateEnum
CREATE TYPE "ReceiptReading" AS ENUM ('NONE', 'READING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "ExpenseClaimStatus" AS ENUM ('DRAFT', 'IN_APPROVAL', 'REJECTED', 'APPROVED', 'PAID');

-- CreateEnum
CREATE TYPE "ExpenseTripStatus" AS ENUM ('DRAFT', 'IN_APPROVAL', 'REJECTED', 'APPROVED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "ApprovalDocType" ADD VALUE 'EXPENSE_TRIP';

-- AlterEnum
ALTER TYPE "ApproverType" ADD VALUE 'MANAGER';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "employeeNumber" TEXT,
ADD COLUMN     "managerId" TEXT;

-- CreateTable
CREATE TABLE "ExpenseSettings" (
    "companyId" TEXT NOT NULL,
    "distanceRate" DECIMAL(8,4) NOT NULL DEFAULT 0.3,
    "distanceUnit" TEXT NOT NULL DEFAULT 'km',
    "receiptFrom" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "allowOverLimit" BOOLEAN NOT NULL DEFAULT true,
    "noApprovalUpTo" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "oldReceiptDays" INTEGER NOT NULL DEFAULT 60,
    "approverRemind" INTEGER NOT NULL DEFAULT 3,
    "unsentRemind" INTEGER NOT NULL DEFAULT 14,
    "aiReading" BOOLEAN NOT NULL DEFAULT true,
    "companyCards" BOOLEAN NOT NULL DEFAULT true,
    "tripApproval" BOOLEAN NOT NULL DEFAULT false,
    "tripApprovalAbove" DECIMAL(18,2) NOT NULL DEFAULT 500,
    "advances" BOOLEAN NOT NULL DEFAULT false,
    "advanceMax" DECIMAL(18,2) NOT NULL DEFAULT 300,
    "payMode" "ExpensePayMode" NOT NULL DEFAULT 'MONTHLY',
    "payDay" INTEGER NOT NULL DEFAULT 31,
    "payCutoff" INTEGER NOT NULL DEFAULT 25,
    "payWeekday" INTEGER NOT NULL DEFAULT 5,
    "payAfterDays" INTEGER NOT NULL DEFAULT 14,
    "nextClaimNumber" INTEGER NOT NULL DEFAULT 1,
    "nextTripNumber" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ExpenseSettings_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "ExpenseType" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "limitAmount" DECIMAL(18,2),
    "limitPer" "ExpenseLimitPer" NOT NULL DEFAULT 'EXPENSE',
    "glAccountId" TEXT,
    "categoryId" TEXT,
    "needsGuests" BOOLEAN NOT NULL DEFAULT false,
    "isDistance" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ExpenseType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "claimId" TEXT,
    "tripId" TEXT,
    "typeId" TEXT,
    "spentOn" DATE,
    "merchant" TEXT,
    "note" TEXT,
    "currencyCode" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,2),
    "privateAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vat" JSONB NOT NULL DEFAULT '[]',
    "paidWith" "ExpensePaidWith" NOT NULL DEFAULT 'OWN',
    "units" INTEGER NOT NULL DEFAULT 1,
    "guests" TEXT,
    "reason" TEXT,
    "distance" DECIMAL(10,1),
    "distanceRate" DECIMAL(8,4),
    "distanceUnit" TEXT,
    "fromPlace" TEXT,
    "toPlace" TEXT,
    "costCentreId" TEXT,
    "projectNo" TEXT,
    "reading" "ReceiptReading" NOT NULL DEFAULT 'NONE',
    "readAt" TIMESTAMP(3),
    "readValue" JSONB,
    "unsure" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "companyAmount" DECIMAL(18,2),
    "companyVat" DECIMAL(18,2),
    "overLimit" DECIMAL(18,2),
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseFile" (
    "expenseId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "ExpenseFile_pkey" PRIMARY KEY ("expenseId")
);

-- CreateTable
CREATE TABLE "ExpenseClaim" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "departmentId" TEXT,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "ExpenseClaimStatus" NOT NULL DEFAULT 'DRAFT',
    "currencyCode" CHAR(3) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "payable" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "advance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "advances" JSONB NOT NULL DEFAULT '[]',
    "comment" TEXT,
    "autoApproved" BOOLEAN NOT NULL DEFAULT false,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "dueOn" DATE,
    "paidOn" DATE,
    "paidById" TEXT,
    "exportedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseTrip" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "departmentId" TEXT,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "estimates" JSONB NOT NULL DEFAULT '[]',
    "estimate" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currencyCode" CHAR(3) NOT NULL,
    "status" "ExpenseTripStatus" NOT NULL DEFAULT 'DRAFT',
    "comment" TEXT,
    "submittedAt" TIMESTAMP(3),
    "advanceAsked" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "advancePaidOn" DATE,
    "advancePaidById" TEXT,
    "advanceReturned" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseTrip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseReminder" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "sentOn" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseType_companyId_name_key" ON "ExpenseType"("companyId", "name");

-- CreateIndex
CREATE INDEX "Expense_tenantId_userId_idx" ON "Expense"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "Expense_claimId_idx" ON "Expense"("claimId");

-- CreateIndex
CREATE INDEX "Expense_tripId_idx" ON "Expense"("tripId");

-- CreateIndex
CREATE INDEX "Expense_companyId_spentOn_idx" ON "Expense"("companyId", "spentOn");

-- CreateIndex
CREATE INDEX "ExpenseFile_hash_idx" ON "ExpenseFile"("hash");

-- CreateIndex
CREATE INDEX "ExpenseClaim_tenantId_status_idx" ON "ExpenseClaim"("tenantId", "status");

-- CreateIndex
CREATE INDEX "ExpenseClaim_userId_idx" ON "ExpenseClaim"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseClaim_companyId_number_key" ON "ExpenseClaim"("companyId", "number");

-- CreateIndex
CREATE INDEX "ExpenseTrip_tenantId_status_idx" ON "ExpenseTrip"("tenantId", "status");

-- CreateIndex
CREATE INDEX "ExpenseTrip_userId_idx" ON "ExpenseTrip"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseTrip_companyId_number_key" ON "ExpenseTrip"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseReminder_kind_refId_sentOn_key" ON "ExpenseReminder"("kind", "refId", "sentOn");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseSettings" ADD CONSTRAINT "ExpenseSettings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseType" ADD CONSTRAINT "ExpenseType_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseType" ADD CONSTRAINT "ExpenseType_glAccountId_fkey" FOREIGN KEY ("glAccountId") REFERENCES "GlAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseType" ADD CONSTRAINT "ExpenseType_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "ExpenseClaim"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "ExpenseTrip"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "ExpenseType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_costCentreId_fkey" FOREIGN KEY ("costCentreId") REFERENCES "CostCentre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseFile" ADD CONSTRAINT "ExpenseFile_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseClaim" ADD CONSTRAINT "ExpenseClaim_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseTrip" ADD CONSTRAINT "ExpenseTrip_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseTrip" ADD CONSTRAINT "ExpenseTrip_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseTrip" ADD CONSTRAINT "ExpenseTrip_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseTrip" ADD CONSTRAINT "ExpenseTrip_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
