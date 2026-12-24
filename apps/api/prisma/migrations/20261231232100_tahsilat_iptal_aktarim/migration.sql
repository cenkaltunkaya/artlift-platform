-- Denetim 24.12.2026, backend-para-13: muhasebeye aktarılmış tahsilat geri alınınca bir sonraki aktarım dosyasının
-- "İptal edilen tahsilatlar" bölümüne girer; hangi dosyada bildirildiği burada tutulur (ikinci kez bildirilmesin).
ALTER TABLE "payment" ADD COLUMN "reversal_export_batch_id" UUID;
