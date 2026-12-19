-- Arıza iptalinde asansör durumu geri dönsün (19.12.2026): açılışta değiştirilen önceki durum saklanır.
ALTER TABLE "fault" ADD COLUMN "prior_run_state" "RunState";
