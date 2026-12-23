'use client';
import type { QrPermissionKind, QrPermissionReason, QrPermissionStatus } from '@artlift/shared';

type Person = { id: string; firstName: string; lastName: string };

/** Ar-Ge tur 6 kalanları: QR okunmuyor → ofisten izin (GET /field/qr-permissions). */
export type QrPermissionRow = {
  id: string;
  userId: string;
  kind: QrPermissionKind;
  faultId: string | null;
  reason: QrPermissionReason;
  note: string;
  status: QrPermissionStatus;
  decidedAt: string | null;
  decisionNote: string;
  usedAt: string | null;
  createdAt: string;
  usable: boolean;
  expiresAt: string | null;
  elevator: { id: string; code: string; name: string; building: { id: string; name: string } } | null;
  fault: { id: string; number: string; trapped: boolean } | null;
  user: Person | null;
  decidedBy: Person | null;
};
export type QrPermissionPage = { items: QrPermissionRow[]; count: number };
