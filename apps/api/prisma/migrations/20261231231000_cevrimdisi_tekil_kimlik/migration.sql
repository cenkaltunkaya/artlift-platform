-- 24.12.2026 (Cenk: "internetsiz kullanabilme"): çevrimdışı kuyruktan tekrar gelen istek ikinci kayıt açmasın.
-- İstemcinin ürettiği kimlik firma içinde tekildir (mevcut desen: payment, leave_request, work_order_entry).
-- Sütunlar boş bırakılabilir (eski istemciler kimlik göndermez); boş değerler tekil dizinde çakışmaz.
ALTER TABLE "fault" ADD COLUMN "client_id" UUID;
CREATE UNIQUE INDEX "fault_tenant_id_client_id_key" ON "fault"("tenant_id", "client_id");

ALTER TABLE "work_order_step" ADD COLUMN "client_id" UUID;
CREATE UNIQUE INDEX "work_order_step_tenant_id_client_id_key" ON "work_order_step"("tenant_id", "client_id");

ALTER TABLE "work_order_customer_task" ADD COLUMN "client_id" UUID;
CREATE UNIQUE INDEX "work_order_customer_task_tenant_id_client_id_key" ON "work_order_customer_task"("tenant_id", "client_id");
