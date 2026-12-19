-- Supplier categories become a managed list with codes. Free-text categories already
-- typed on suppliers are kept: each distinct text becomes a list entry (codes 900, 901, ...).

-- CreateTable
CREATE TABLE "Category" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Category_tenantId_code_key" ON "Category"("tenantId", "code");
ALTER TABLE "Category" ADD CONSTRAINT "Category_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Supplier" ADD COLUMN "categoryId" TEXT, ADD COLUMN "erpNumber" TEXT;

-- Carry over existing free-text categories
INSERT INTO "Category" ("id", "tenantId", "code", "name")
SELECT 'mig_' || md5("tenantId" || name), "tenantId",
       (899 + row_number() OVER (PARTITION BY "tenantId" ORDER BY name))::text, name
FROM (SELECT DISTINCT "tenantId", trim("category") AS name FROM "Supplier"
      WHERE "category" IS NOT NULL AND trim("category") <> '') t;

UPDATE "Supplier" s SET "categoryId" = c."id"
FROM "Category" c
WHERE c."tenantId" = s."tenantId" AND c."name" = trim(s."category");

ALTER TABLE "Supplier" DROP COLUMN "category";

CREATE INDEX "Supplier_tenantId_erpNumber_idx" ON "Supplier"("tenantId", "erpNumber");
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
