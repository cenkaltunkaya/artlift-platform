/**
 * 24.12.2026 denetim (mobil-13) — QR ile okutulan asansör ustanın telefondaki listesinde yoksa (arkadaşının yerine bakım,
 * havuzdaki arıza, yeni atama) çekim varken SUNUCUYA sorulur: web saha ekranıyla aynı uç (`GET /maintenance/scan/<kod>`),
 * aynı kural ve yetki. Burada yalnız "ne gösterilecek" kararı var; iş kuralı sunucuda.
 */
export type ScanContext = {
  elevator: { id: string; code: string; name: string; building: { id: string; name: string; hasLocation: boolean } };
  faults: { id: string; number: string; status: string; trapped: boolean; assignedToMe: boolean }[];
  maintenance: { id: string; status: string; mine: boolean; inProgressByMe: boolean } | null;
  /** Bakım neden başlatılamıyor (kırmızı etiket); engel yoksa null. */
  maintenanceBlocked?: 'RED_LABEL' | null;
  suggestion: { action: 'FAULT_ARRIVE' | 'MAINTENANCE_RESUME' | 'MAINTENANCE_START' | 'NONE'; faultId?: string; maintenanceId?: string };
};

/** Listede olmayan kod için yapılacak: çekim varsa sunucuya sor, yoksa bugünkü mesaj. */
export function scanFallback(a: { inPackage: boolean; online: boolean }): 'OPEN' | 'ASK_SERVER' | 'NOT_IN_PACKAGE' {
  if (a.inPackage) return 'OPEN';
  return a.online ? 'ASK_SERVER' : 'NOT_IN_PACKAGE';
}

export type RemoteOption =
  | { kind: 'FAULT_OPEN'; faultId: string; number: string; trapped: boolean }
  | { kind: 'FAULT_CLAIM'; faultId: string; number: string; trapped: boolean }
  | { kind: 'MAINTENANCE_RESUME'; maintenanceId: string }
  | { kind: 'MAINTENANCE_START'; maintenanceId: string; confirmOpenFault: boolean };

/**
 * Sunucunun yanıtından ekrandaki düğmeler. Sıra web ile aynı: önce bana atanmış arıza, sonra havuzdaki (mahsur önce),
 * sonra bakım. Düğme yalnız kişinin izni varsa çıkar; sunucu yine de her isteği kendisi denetler.
 */
export function remoteOptions(ctx: ScanContext, can: (permission: string) => boolean): RemoteOption[] {
  const out: RemoteOption[] = [];
  const mine = ctx.faults.filter((f) => f.assignedToMe);
  for (const f of mine) out.push({ kind: 'FAULT_OPEN', faultId: f.id, number: f.number, trapped: f.trapped });
  if (can('fault.claim'))
    for (const f of ctx.faults.filter((x) => !x.assignedToMe && x.status === 'OPEN').sort((a, b) => Number(b.trapped) - Number(a.trapped)))
      out.push({ kind: 'FAULT_CLAIM', faultId: f.id, number: f.number, trapped: f.trapped });
  const m = ctx.maintenance;
  if (m && can('maintenance.perform')) {
    if (m.inProgressByMe) out.push({ kind: 'MAINTENANCE_RESUME', maintenanceId: m.id });
    else if (m.status === 'PLANNED' && !ctx.maintenanceBlocked && (ctx.suggestion.action === 'MAINTENANCE_START' || ctx.suggestion.action === 'FAULT_ARRIVE'))
      out.push({ kind: 'MAINTENANCE_START', maintenanceId: m.id, confirmOpenFault: mine.length > 0 });
  }
  return out;
}
