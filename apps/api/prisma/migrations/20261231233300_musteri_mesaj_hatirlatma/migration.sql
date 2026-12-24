-- Denetim 24.12.2026 (backend-saha-17): bir iş günü cevapsız kalan müşteri mesajı için hatırlatma (mesaj başına bir kez).
ALTER TABLE "conversation" ADD COLUMN "unanswered_reminded_at" TIMESTAMPTZ(3);
