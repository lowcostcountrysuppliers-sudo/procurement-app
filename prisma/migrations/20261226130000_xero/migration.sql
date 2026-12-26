-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "xeroAsked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "xeroError" TEXT,
ADD COLUMN     "xeroFor" TIMESTAMP(3),
ADD COLUMN     "xeroFound" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "xeroId" TEXT,
ADD COLUMN     "xeroOrg" TEXT;

-- AlterTable
ALTER TABLE "Tenant" ALTER COLUMN "modulesOff" SET DEFAULT ARRAY['xero']::TEXT[];

-- CreateTable
CREATE TABLE "XeroLink" (
    "companyId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "orgName" TEXT NOT NULL,
    "shortCode" TEXT,
    "connectionId" TEXT,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "accessUntil" TIMESTAMP(3),
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brokenAt" TIMESTAMP(3),
    "sendOn" BOOLEAN NOT NULL DEFAULT true,
    "asDraft" BOOLEAN NOT NULL DEFAULT true,
    "readPaid" BOOLEAN NOT NULL DEFAULT true,
    "accounts" JSONB NOT NULL DEFAULT '{}',
    "taxes" JSONB NOT NULL DEFAULT '{}',
    "defaultAccount" TEXT,
    "lists" JSONB NOT NULL DEFAULT '{}',
    "listsAt" TIMESTAMP(3),
    "lookedAt" TIMESTAMP(3),

    CONSTRAINT "XeroLink_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "XeroContact" (
    "companyId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,

    CONSTRAINT "XeroContact_pkey" PRIMARY KEY ("companyId","supplierId")
);

-- CreateIndex
CREATE INDEX "XeroLink_orgId_idx" ON "XeroLink"("orgId");

-- AddForeignKey
ALTER TABLE "XeroLink" ADD CONSTRAINT "XeroLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XeroLink" ADD CONSTRAINT "XeroLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XeroContact" ADD CONSTRAINT "XeroContact_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XeroContact" ADD CONSTRAINT "XeroContact_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Xero starts switched off for everybody: its free plan has 5 places. The platform owner switches it on per customer.
UPDATE "Tenant" SET "modulesOff" = array_append("modulesOff", 'xero') WHERE NOT 'xero' = ANY("modulesOff");
UPDATE "CustomerInvitation" SET "modulesOff" = array_append("modulesOff", 'xero') WHERE NOT 'xero' = ANY("modulesOff");
