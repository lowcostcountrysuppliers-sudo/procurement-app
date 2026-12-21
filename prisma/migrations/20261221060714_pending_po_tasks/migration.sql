-- POs already waiting for approval before workflows existed get one "Any approver" step.
INSERT INTO "ApprovalTask" ("id", "tenantId", "companyId", "docType", "docId", "round", "stepNo", "label", "status", "createdAt")
SELECT 'mig_' || po."id", po."tenantId", po."companyId", 'PURCHASE_ORDER', po."id", 1, 1, 'Any approver', 'PENDING', now()
FROM "PurchaseOrder" po
WHERE po."status" = 'PENDING_APPROVAL'
  AND NOT EXISTS (SELECT 1 FROM "ApprovalTask" t WHERE t."docId" = po."id");
