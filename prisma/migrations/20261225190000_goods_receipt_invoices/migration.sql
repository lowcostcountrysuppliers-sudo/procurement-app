-- CreateEnum
CREATE TYPE "InvoiceApproval" AS ENUM ('MANAGER', 'FINANCE', 'MANAGER_FINANCE');

-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'DIFFERENCE', 'WAITING_GOODS', 'ON_HOLD', 'WAITING_CREDIT', 'IN_APPROVAL', 'REJECTED', 'READY', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InvoiceDecision" AS ENUM ('ACCEPT', 'REJECT', 'HOLD');

-- AlterEnum
ALTER TYPE "ApprovalDocType" ADD VALUE 'INVOICE';

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "closedAuto" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "noMoreAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "InvoiceSettings" (
    "companyId" TEXT NOT NULL,
    "pricePct" DECIMAL(5,2) NOT NULL DEFAULT 2,
    "priceMax" DECIMAL(18,2) NOT NULL DEFAULT 20,
    "qtyPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "rounding" DECIMAL(18,2) NOT NULL DEFAULT 1,
    "buyerMax" DECIMAL(18,2) NOT NULL DEFAULT 100,
    "aboveBuyer" "InvoiceApproval" NOT NULL DEFAULT 'MANAGER',
    "withoutPo" "InvoiceApproval" NOT NULL DEFAULT 'MANAGER_FINANCE',
    "receiptGoods" BOOLEAN NOT NULL DEFAULT true,
    "receiptServices" BOOLEAN NOT NULL DEFAULT true,
    "aiReading" BOOLEAN NOT NULL DEFAULT true,
    "nextReceiptNumber" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "InvoiceSettings_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "GoodsReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "receivedOn" DATE NOT NULL,
    "deliveryNoteNo" TEXT,
    "createdById" TEXT NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoodsReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoodsReceiptLine" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "poLineNo" INTEGER NOT NULL,
    "itemNo" TEXT,
    "description" TEXT NOT NULL,
    "uom" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "damaged" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reason" TEXT,

    CONSTRAINT "GoodsReceiptLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoodsReceiptFile" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "poLineNo" INTEGER,
    "fileName" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "GoodsReceiptFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" "InvoiceKind" NOT NULL DEFAULT 'INVOICE',
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "supplierId" TEXT,
    "supplierName" TEXT,
    "number" TEXT,
    "numberKey" TEXT,
    "notDouble" BOOLEAN NOT NULL DEFAULT false,
    "invoiceDate" DATE,
    "dueOn" DATE,
    "currencyCode" CHAR(3) NOT NULL,
    "net" DECIMAL(18,2),
    "vat" DECIMAL(18,2),
    "total" DECIMAL(18,2),
    "withoutPo" BOOLEAN NOT NULL DEFAULT false,
    "approverId" TEXT,
    "creditForId" TEXT,
    "note" TEXT,
    "difference" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "approvedDiff" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "reading" "ReceiptReading" NOT NULL DEFAULT 'NONE',
    "readValue" JSONB,
    "unsure" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "paidOn" DATE,
    "paidById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "poId" TEXT,
    "poLineNo" INTEGER,
    "itemNo" TEXT,
    "supplierPartNo" TEXT,
    "description" TEXT NOT NULL,
    "itemKey" TEXT,
    "quantity" DECIMAL(18,4) NOT NULL,
    "uom" TEXT,
    "lineTotal" DECIMAL(18,2) NOT NULL,
    "categoryId" TEXT,
    "glAccountId" TEXT,
    "costCentreId" TEXT,
    "departmentId" TEXT,
    "projectNo" TEXT,
    "check" JSONB,
    "decision" "InvoiceDecision",
    "decidedDiff" DECIMAL(18,2),
    "reason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "creditedQty" DECIMAL(18,4) NOT NULL DEFAULT 0,

    CONSTRAINT "InvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceFile" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "isMain" BOOLEAN NOT NULL DEFAULT false,
    "fileName" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceComment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PoPriceTask" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "poLineNo" INTEGER NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "oldPrice" DECIMAL(18,6) NOT NULL,
    "newPrice" DECIMAL(18,6) NOT NULL,
    "doneAt" TIMESTAMP(3),
    "doneById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PoPriceTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GoodsReceipt_poId_idx" ON "GoodsReceipt"("poId");

-- CreateIndex
CREATE INDEX "GoodsReceipt_tenantId_receivedOn_idx" ON "GoodsReceipt"("tenantId", "receivedOn");

-- CreateIndex
CREATE UNIQUE INDEX "GoodsReceipt_companyId_number_key" ON "GoodsReceipt"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "GoodsReceiptLine_receiptId_poLineNo_key" ON "GoodsReceiptLine"("receiptId", "poLineNo");

-- CreateIndex
CREATE INDEX "GoodsReceiptFile_receiptId_idx" ON "GoodsReceiptFile"("receiptId");

-- CreateIndex
CREATE INDEX "Invoice_companyId_status_idx" ON "Invoice"("companyId", "status");

-- CreateIndex
CREATE INDEX "Invoice_supplierId_numberKey_idx" ON "Invoice"("supplierId", "numberKey");

-- CreateIndex
CREATE INDEX "Invoice_creditForId_idx" ON "Invoice"("creditForId");

-- CreateIndex
CREATE INDEX "Invoice_companyId_dueOn_idx" ON "Invoice"("companyId", "dueOn");

-- CreateIndex
CREATE INDEX "InvoiceLine_poId_poLineNo_idx" ON "InvoiceLine"("poId", "poLineNo");

-- CreateIndex
CREATE INDEX "InvoiceLine_itemKey_idx" ON "InvoiceLine"("itemKey");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceLine_invoiceId_lineNo_key" ON "InvoiceLine"("invoiceId", "lineNo");

-- CreateIndex
CREATE INDEX "InvoiceFile_invoiceId_idx" ON "InvoiceFile"("invoiceId");

-- CreateIndex
CREATE INDEX "InvoiceFile_hash_idx" ON "InvoiceFile"("hash");

-- CreateIndex
CREATE INDEX "InvoiceComment_invoiceId_idx" ON "InvoiceComment"("invoiceId");

-- CreateIndex
CREATE INDEX "PoPriceTask_poId_doneAt_idx" ON "PoPriceTask"("poId", "doneAt");

-- CreateIndex
CREATE UNIQUE INDEX "PoPriceTask_invoiceId_poId_poLineNo_key" ON "PoPriceTask"("invoiceId", "poId", "poLineNo");

-- AddForeignKey
ALTER TABLE "InvoiceSettings" ADD CONSTRAINT "InvoiceSettings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceiptLine" ADD CONSTRAINT "GoodsReceiptLine_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "GoodsReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoodsReceiptFile" ADD CONSTRAINT "GoodsReceiptFile_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "GoodsReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_creditForId_fkey" FOREIGN KEY ("creditForId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_glAccountId_fkey" FOREIGN KEY ("glAccountId") REFERENCES "GlAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_costCentreId_fkey" FOREIGN KEY ("costCentreId") REFERENCES "CostCentre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceFile" ADD CONSTRAINT "InvoiceFile_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceComment" ADD CONSTRAINT "InvoiceComment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceComment" ADD CONSTRAINT "InvoiceComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PoPriceTask" ADD CONSTRAINT "PoPriceTask_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PoPriceTask" ADD CONSTRAINT "PoPriceTask_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Company admins may receive goods for every order. The new Warehouse role is added by the app.
UPDATE "Role" SET "permissions" = array_append("permissions", 'goods.receive')
WHERE "key" = 'admin' AND "isBuiltIn" = true AND NOT ('goods.receive' = ANY("permissions"));
