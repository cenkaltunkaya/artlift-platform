'use client';
import { Accessibility, BedSingle, Box, Car, Droplets, MoveUpRight, Package, PackageOpen, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { ElevatorIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';

const TYPE_ICON: Record<string, LucideIcon> = {
  PASSENGER: ElevatorIcon,
  MRL: ElevatorIcon,
  FREIGHT: Package,
  GOODS_PASSENGER: PackageOpen,
  STRETCHER: BedSingle,
  HYDRAULIC: Droplets,
  DUMBWAITER: UtensilsCrossed,
  VEHICLE: Car,
  PLATFORM: Accessibility,
  ESCALATOR: MoveUpRight,
};

const DOT: Record<string, string> = {
  WAITING_PARTS: 'bg-warning',
  NOT_WORKING: 'bg-danger',
};

/** Listede asansör tipini ikonla gösterir; çalışmıyor veya parça bekliyorsa köşede renkli nokta çıkar. */
export function ElevatorTile({ type, runState }: { type: string; runState: string }) {
  const t = useTranslations('elevators.type');
  const Icon = TYPE_ICON[type] ?? Box;
  return (
    <span title={t.has(type) ? t(type) : undefined} className="relative flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas text-muted">
      <Icon className="size-5" aria-hidden />
      {DOT[runState] && <span aria-hidden className={`absolute -end-0.5 -top-0.5 size-3 rounded-full ring-2 ring-surface ${DOT[runState]}`} />}
    </span>
  );
}
