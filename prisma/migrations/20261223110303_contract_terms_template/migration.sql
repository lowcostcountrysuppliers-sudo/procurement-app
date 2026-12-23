-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "termsTemplateId" TEXT,
ADD COLUMN     "termsText" TEXT;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_termsTemplateId_fkey" FOREIGN KEY ("termsTemplateId") REFERENCES "TermsTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
