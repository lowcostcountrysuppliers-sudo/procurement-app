-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "deliveryReminderDays" INTEGER NOT NULL DEFAULT 5;

-- CreateTable
CREATE TABLE "DeliveryReminder" (
    "id" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "deliveryDate" DATE NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryReminder_poId_kind_deliveryDate_key" ON "DeliveryReminder"("poId", "kind", "deliveryDate");

-- AddForeignKey
ALTER TABLE "DeliveryReminder" ADD CONSTRAINT "DeliveryReminder_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
