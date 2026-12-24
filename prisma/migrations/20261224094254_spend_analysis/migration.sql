-- CreateEnum
CREATE TYPE "SpendKind" AS ENUM ('DIRECT', 'INDIRECT');

-- CreateEnum
CREATE TYPE "SpendImportStatus" AS ENUM ('CHECKING', 'SAVED');

-- CreateEnum
CREATE TYPE "SpendRuleField" AS ENUM ('CATEGORY_TEXT', 'ITEM', 'MATERIAL_GROUP', 'SUPPLIER', 'GL', 'COST_CENTRE');

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "glCode" TEXT,
ADD COLUMN     "kind" "SpendKind";

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "costCentreRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "glRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PurchaseOrderLine" ADD COLUMN     "deliveredOn" DATE,
ADD COLUMN     "glAccountId" TEXT;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "lowCostCountries" TEXT[] DEFAULT ARRAY['AL', 'AM', 'AZ', 'BA', 'BD', 'BG', 'BY', 'CN', 'CZ', 'EE', 'GE', 'HR', 'HU', 'ID', 'IN', 'KH', 'KZ', 'LA', 'LK', 'LT', 'LV', 'MD', 'ME', 'MK', 'MM', 'MN', 'MY', 'NP', 'PH', 'PK', 'PL', 'RO', 'RS', 'SI', 'SK', 'TH', 'TR', 'UA', 'UZ', 'VN', 'XK']::TEXT[],
ADD COLUMN     "spendBands" INTEGER[] DEFAULT ARRAY[1000, 10000, 50000]::INTEGER[];

-- CreateTable
CREATE TABLE "GlAccount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "GlAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpendImport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "status" "SpendImportStatus" NOT NULL DEFAULT 'CHECKING',
    "fileName" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "headerRow" INTEGER NOT NULL DEFAULT 0,
    "sheet" JSONB,
    "options" JSONB NOT NULL DEFAULT '{}',
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "problems" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "savedAt" TIMESTAMP(3),

    CONSTRAINT "SpendImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpendRow" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currencyCode" CHAR(3) NOT NULL,
    "quantity" DECIMAL(18,4),
    "description" TEXT,
    "categoryId" TEXT,
    "categoryText" TEXT,
    "itemNo" TEXT,
    "materialGroup" TEXT,
    "glCode" TEXT,
    "costCentre" TEXT,
    "department" TEXT,
    "invoiceNo" TEXT,
    "poNo" TEXT,
    "extra" JSONB,

    CONSTRAINT "SpendRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpendRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "field" "SpendRuleField" NOT NULL,
    "value" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SpendRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierAlias" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,

    CONSTRAINT "SupplierAlias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GlAccount_tenantId_idx" ON "GlAccount"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "GlAccount_companyId_code_key" ON "GlAccount"("companyId", "code");

-- CreateIndex
CREATE INDEX "SpendImport_tenantId_status_idx" ON "SpendImport"("tenantId", "status");

-- CreateIndex
CREATE INDEX "SpendRow_tenantId_date_idx" ON "SpendRow"("tenantId", "date");

-- CreateIndex
CREATE INDEX "SpendRow_importId_idx" ON "SpendRow"("importId");

-- CreateIndex
CREATE INDEX "SpendRow_supplierId_idx" ON "SpendRow"("supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "SpendRule_tenantId_field_value_key" ON "SpendRule"("tenantId", "field", "value");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierAlias_tenantId_name_key" ON "SupplierAlias"("tenantId", "name");

-- AddForeignKey
ALTER TABLE "GlAccount" ADD CONSTRAINT "GlAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GlAccount" ADD CONSTRAINT "GlAccount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_glAccountId_fkey" FOREIGN KEY ("glAccountId") REFERENCES "GlAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendImport" ADD CONSTRAINT "SpendImport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendImport" ADD CONSTRAINT "SpendImport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendRow" ADD CONSTRAINT "SpendRow_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendRow" ADD CONSTRAINT "SpendRow_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendRow" ADD CONSTRAINT "SpendRow_importId_fkey" FOREIGN KEY ("importId") REFERENCES "SpendImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendRow" ADD CONSTRAINT "SpendRow_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendRow" ADD CONSTRAINT "SpendRow_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendRule" ADD CONSTRAINT "SpendRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpendRule" ADD CONSTRAINT "SpendRule_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierAlias" ADD CONSTRAINT "SupplierAlias_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierAlias" ADD CONSTRAINT "SupplierAlias_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The suggested categories have an obvious kind; the admin decides about the others in Settings.
UPDATE "Category" SET "kind" = 'DIRECT' WHERE lower("name") IN ('raw material', 'label');
UPDATE "Category" SET "kind" = 'INDIRECT' WHERE lower("name") IN ('facilities', 'insurance', 'it', 'legal', 'recruitment', 'maintenance', 'cars', 'management consulting', 'hardware', 'software', 'capital equipment', 'hotel', 'flight');
