-- AlterTable
ALTER TABLE "SpendRow" ADD COLUMN "paymentTerm" TEXT, ADD COLUMN "buyer" TEXT;

-- Purchases uploaded earlier kept these columns under their own heading.
UPDATE "SpendRow" r SET "paymentTerm" = left(x.v, 100) FROM (
  SELECT DISTINCT ON (s."id") s."id", e.value AS v FROM "SpendRow" s, jsonb_each_text(CASE WHEN jsonb_typeof(s."extra") = 'object' THEN s."extra" ELSE '{}' END) e
  WHERE regexp_replace(lower(e.key), '[^a-z]', '', 'g') IN ('paymentterm', 'paymentterms', 'paymenttermno', 'paymenttermcode', 'paymenttermdescription', 'paymenttermsdescription', 'termsofpayment', 'zahlungsbedingung', 'zahlungsbedingungen')
  ORDER BY s."id", (e.value ~ '[0-9]') DESC, length(e.key)
) x WHERE x."id" = r."id";
UPDATE "SpendRow" r SET "buyer" = left(x.v, 100) FROM (
  SELECT DISTINCT ON (s."id") s."id", e.value AS v FROM "SpendRow" s, jsonb_each_text(CASE WHEN jsonb_typeof(s."extra") = 'object' THEN s."extra" ELSE '{}' END) e
  WHERE regexp_replace(lower(e.key), '[^a-z]', '', 'g') IN ('buyer', 'buyername', 'purchaser')
  ORDER BY s."id", length(e.key)
) x WHERE x."id" = r."id";
