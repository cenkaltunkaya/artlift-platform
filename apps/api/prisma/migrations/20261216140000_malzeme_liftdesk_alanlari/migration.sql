-- AlterTable
ALTER TABLE "material" ADD COLUMN     "accounting_code" TEXT,
ADD COLUMN     "receipt_name" VARCHAR(30),
ADD COLUMN     "show_in_field" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "warranty_years" INTEGER;
