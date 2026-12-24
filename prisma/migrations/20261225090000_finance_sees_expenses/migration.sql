-- Finance works with expenses: no list of purchase orders and contracts. Only the ones an approval rule sends to them.
UPDATE "Role" SET "permissions" = array_remove(array_remove("permissions", 'request.read.all'), 'contract.read')
WHERE "key" = 'finance' AND "isBuiltIn" = true;
