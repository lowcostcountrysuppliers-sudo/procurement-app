-- CreateEnum
CREATE TYPE "CatalogImportStatus" AS ENUM ('CHECKING', 'SAVED');

-- AlterTable
ALTER TABLE "PurchaseOrderLine" ADD COLUMN     "catalogContract" TEXT,
ADD COLUMN     "catalogItemId" TEXT,
ADD COLUMN     "catalogPrice" DECIMAL(18,6),
ALTER COLUMN "unitPrice" SET DATA TYPE DECIMAL(18,6);

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "catalogChangePct" DECIMAL(4,1) NOT NULL DEFAULT 10;

-- CreateTable
CREATE TABLE "CatalogItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "supplierPartNo" TEXT NOT NULL,
    "partKey" TEXT NOT NULL,
    "erpPartNo" TEXT,
    "erpKey" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'pcs',
    "manufacturer" TEXT,
    "manufacturerPartNo" TEXT,
    "mfrKey" TEXT,
    "categoryId" TEXT,
    "minQty" DECIMAL(18,4),
    "packSize" DECIMAL(18,4),
    "leadTimeDays" INTEGER,
    "link" TEXT,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "offByImportId" TEXT,
    "importId" TEXT,
    "searchText" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogPrice" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "price" DECIMAL(18,6) NOT NULL,
    "currencyCode" CHAR(3) NOT NULL,
    "breaks" JSONB NOT NULL DEFAULT '[]',
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "importId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogImport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "status" "CatalogImportStatus" NOT NULL DEFAULT 'CHECKING',
    "sheets" JSONB NOT NULL DEFAULT '[]',
    "sheetName" TEXT NOT NULL DEFAULT '',
    "file" BYTEA,
    "headerRow" INTEGER NOT NULL DEFAULT 0,
    "headKey" TEXT NOT NULL,
    "data" BYTEA,
    "options" JSONB NOT NULL DEFAULT '{}',
    "added" INTEGER NOT NULL DEFAULT 0,
    "priced" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "switchedOff" INTEGER NOT NULL DEFAULT 0,
    "problems" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "savedAt" TIMESTAMP(3),

    CONSTRAINT "CatalogImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogBasketItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogBasketItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CatalogItem_tenantId_erpKey_idx" ON "CatalogItem"("tenantId", "erpKey");

-- CreateIndex
CREATE INDEX "CatalogItem_tenantId_mfrKey_idx" ON "CatalogItem"("tenantId", "mfrKey");

-- CreateIndex
CREATE INDEX "CatalogItem_categoryId_idx" ON "CatalogItem"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogItem_supplierId_partKey_key" ON "CatalogItem"("supplierId", "partKey");

-- CreateIndex
CREATE INDEX "CatalogPrice_itemId_validFrom_idx" ON "CatalogPrice"("itemId", "validFrom");

-- CreateIndex
CREATE INDEX "CatalogPrice_importId_idx" ON "CatalogPrice"("importId");

-- CreateIndex
CREATE INDEX "CatalogImport_tenantId_createdAt_idx" ON "CatalogImport"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "CatalogImport_supplierId_headKey_idx" ON "CatalogImport"("supplierId", "headKey");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogBasketItem_userId_itemId_key" ON "CatalogBasketItem"("userId", "itemId");

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "CatalogItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogPrice" ADD CONSTRAINT "CatalogPrice_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogImport" ADD CONSTRAINT "CatalogImport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogImport" ADD CONSTRAINT "CatalogImport_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogBasketItem" ADD CONSTRAINT "CatalogBasketItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogBasketItem" ADD CONSTRAINT "CatalogBasketItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

