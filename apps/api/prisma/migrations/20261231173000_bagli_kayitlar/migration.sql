-- Bağlı kayıtlar ve test verisi toplu temizliği (22.12.2026, docs/01 "Bağlı kayıtlar ve zincirle iptal").
-- Teslim edilmiş iş emri değişmez; yalnız test verisi temizliğinde gizlenebilmesi için silinme işareti
-- (deleted_at, deleted_by_id) değiştirilebilir alanlara eklenir. Tutanak, durum ve diğer alanlar yine kilitlidir.
CREATE OR REPLACE FUNCTION work_order_delivered_locked() RETURNS trigger AS $$
DECLARE keep text[] := ARRAY['ack_at', 'ack_by_id', 'manager_sms_at', 'billing_status', 'updated_at', 'version', 'deleted_at', 'deleted_by_id'];
BEGIN
  IF OLD.status = 'DELIVERED' AND (to_jsonb(NEW) - keep) IS DISTINCT FROM (to_jsonb(OLD) - keep) THEN
    RAISE EXCEPTION 'WORK_ORDER_DELIVERED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
