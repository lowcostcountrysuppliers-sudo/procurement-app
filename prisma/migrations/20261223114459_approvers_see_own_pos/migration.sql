-- Manager, Director and Legal are approvers: they see only the purchase orders routed to them
-- for approval (not the whole list), and contracts from approval onwards.
UPDATE "Role" SET "permissions" = array_remove(array_remove("permissions", 'request.read.all'), 'request.create')
WHERE "key" IN ('manager', 'director', 'legal') AND "isBuiltIn" = true;
