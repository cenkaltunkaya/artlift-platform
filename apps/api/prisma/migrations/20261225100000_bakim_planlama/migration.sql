-- Bakım planlama: asansörün varsayılan bakım günü ve bakımın planlanan günü
ALTER TABLE "elevator" ADD COLUMN "maintenance_day" INTEGER;
ALTER TABLE "elevator" ADD CONSTRAINT "elevator_maintenance_day_check" CHECK ("maintenance_day" IS NULL OR ("maintenance_day" BETWEEN 1 AND 28));
ALTER TABLE "maintenance" ADD COLUMN "planned_date" DATE;
CREATE INDEX "maintenance_tenant_id_planned_date_idx" ON "maintenance"("tenant_id", "planned_date");

-- O ayki sorumlu (devralan) teknisyenin adı listede gösterilebilsin diye ilişki. Personel silinmez, yetim kayıt yok.
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_assigned_technician_id_fkey" FOREIGN KEY ("assigned_technician_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
