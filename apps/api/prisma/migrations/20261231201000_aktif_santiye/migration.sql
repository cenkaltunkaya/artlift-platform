-- Aktif şantiyeler (24.12.2026, Cenk): iş emrine öncelik (Acil / Önemli / Normal).
CREATE TYPE "WorkOrderPriority" AS ENUM ('URGENT', 'IMPORTANT', 'NORMAL');
ALTER TABLE "work_order" ADD COLUMN "priority" "WorkOrderPriority" NOT NULL DEFAULT 'NORMAL';
