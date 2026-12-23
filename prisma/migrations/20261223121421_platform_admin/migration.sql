-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "platformCodeExpires" TIMESTAMP(3),
ADD COLUMN     "platformCodeHash" TEXT,
ADD COLUMN     "platformCodeTries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "platformUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "modulesOff" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "paidFrom" DATE,
ADD COLUMN     "paidUntil" DATE,
ADD COLUMN     "platformNotes" TEXT,
ADD COLUMN     "priceCurrency" CHAR(3) NOT NULL DEFAULT 'EUR',
ADD COLUMN     "pricePerUser" DECIMAL(10,2),
ADD COLUMN     "seats" INTEGER,
ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "trialEndsAt" DATE;

-- Customers that already exist get the same one-month free trial, counted from the day they joined.
UPDATE "Tenant" SET "trialEndsAt" = ("createdAt" + INTERVAL '1 month')::date;
