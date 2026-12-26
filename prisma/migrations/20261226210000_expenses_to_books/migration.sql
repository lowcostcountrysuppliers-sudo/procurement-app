-- Approved expense claims go to Xero or QuickBooks. Off until Finance switches it on.
ALTER TABLE "ExpenseSettings" ADD COLUMN "booksFrom" TIMESTAMP(3), ADD COLUMN "booksReadPaid" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "booksCards" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "booksCardAccount" TEXT, ADD COLUMN "booksAdvanceAccount" TEXT;
ALTER TABLE "ExpenseClaim" ADD COLUMN "booksId" TEXT, ADD COLUMN "booksOrg" TEXT, ADD COLUMN "booksError" TEXT, ADD COLUMN "booksAsked" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "booksDoneAt" TIMESTAMP(3), ADD COLUMN "booksNoFile" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Expense" ADD COLUMN "booksId" TEXT;
ALTER TABLE "XeroLink" ADD COLUMN "cardRights" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "BooksPerson" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "org" TEXT NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "contactId" TEXT NOT NULL,
  CONSTRAINT "BooksPerson_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BooksPerson_companyId_userId_org_currency_key" ON "BooksPerson"("companyId", "userId", "org", "currency");
ALTER TABLE "BooksPerson" ADD CONSTRAINT "BooksPerson_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BooksPerson" ADD CONSTRAINT "BooksPerson_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
