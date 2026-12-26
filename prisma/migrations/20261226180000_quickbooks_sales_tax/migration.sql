-- One accounting program per company: the fields on an invoice no longer belong to Xero only.
ALTER TABLE "Invoice" RENAME COLUMN "xeroId" TO "booksId";
ALTER TABLE "Invoice" RENAME COLUMN "xeroOrg" TO "booksOrg";
ALTER TABLE "Invoice" RENAME COLUMN "xeroFound" TO "booksFound";
ALTER TABLE "Invoice" RENAME COLUMN "xeroFor" TO "booksFor";
ALTER TABLE "Invoice" RENAME COLUMN "xeroAsked" TO "booksAsked";
ALTER TABLE "Invoice" RENAME COLUMN "xeroError" TO "booksError";

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "deliveryAddressId" TEXT;

-- AlterTable
ALTER TABLE "Tenant" ALTER COLUMN "modulesOff" SET DEFAULT ARRAY['xero', 'quickbooks']::TEXT[];

-- CreateTable
CREATE TABLE "QuickbooksLink" (
    "companyId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "realmId" TEXT NOT NULL,
    "orgName" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "multiCurrency" BOOLEAN NOT NULL DEFAULT false,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "accessUntil" TIMESTAMP(3),
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brokenAt" TIMESTAMP(3),
    "sendOn" BOOLEAN NOT NULL DEFAULT true,
    "readPaid" BOOLEAN NOT NULL DEFAULT true,
    "taxOwnLine" BOOLEAN NOT NULL DEFAULT false,
    "taxAccount" TEXT,
    "accounts" JSONB NOT NULL DEFAULT '{}',
    "defaultAccount" TEXT,
    "lists" JSONB NOT NULL DEFAULT '{}',
    "listsAt" TIMESTAMP(3),
    "lookedAt" TIMESTAMP(3),

    CONSTRAINT "QuickbooksLink_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "QuickbooksVendor" (
    "companyId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "vendorId" TEXT NOT NULL,

    CONSTRAINT "QuickbooksVendor_pkey" PRIMARY KEY ("companyId","supplierId","currency")
);

-- CreateTable
CREATE TABLE "DeliveryAddress" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "taxRate" DECIMAL(6,3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "DeliveryAddress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuickbooksLink_realmId_idx" ON "QuickbooksLink"("realmId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryAddress_companyId_name_key" ON "DeliveryAddress"("companyId", "name");

-- AddForeignKey
ALTER TABLE "QuickbooksLink" ADD CONSTRAINT "QuickbooksLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuickbooksLink" ADD CONSTRAINT "QuickbooksLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuickbooksVendor" ADD CONSTRAINT "QuickbooksVendor_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuickbooksVendor" ADD CONSTRAINT "QuickbooksVendor_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAddress" ADD CONSTRAINT "DeliveryAddress_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAddress" ADD CONSTRAINT "DeliveryAddress_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_deliveryAddressId_fkey" FOREIGN KEY ("deliveryAddressId") REFERENCES "DeliveryAddress"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- QuickBooks starts switched off for everybody; the platform owner switches it on per customer.
UPDATE "Tenant" SET "modulesOff" = array_append("modulesOff", 'quickbooks') WHERE NOT ('quickbooks' = ANY ("modulesOff"));
-- An invitation that was sent before QuickBooks existed does not include it.
UPDATE "CustomerInvitation" SET "modulesOff" = array_append("modulesOff", 'quickbooks') WHERE "acceptedAt" IS NULL AND NOT ('quickbooks' = ANY ("modulesOff"));
