'use client';
import { CloudUpload, WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';
import { usePendingActions, type ActionKind } from '@/lib/field-actions';
import { useOffline } from '@/lib/offline';

/** İnternet yokken sönük kalan düğmenin altındaki sebep yazısı ("Bu işlem internet ister"). Çevrimiçiyken görünmez. */
export function NeedsInternet({ className }: { className?: string }) {
  const t = useTranslations('offline');
  const offline = useOffline();
  if (!offline) return null;
  return (
    <p data-testid="needs-internet" className={cn('flex items-center gap-1.5 text-[0.8125rem] text-muted', className)}>
      <WifiOff className="size-4 shrink-0" aria-hidden />
      {t('needsInternet')}
    </p>
  );
}

/** Telefonda bekleyen kayıt satırı ("Gönderilmeyi bekliyor"). */
export function WaitingToSend({ text, className }: { text?: string; className?: string }) {
  const t = useTranslations('offline');
  return (
    <p data-testid="waiting-to-send" className={cn('flex items-center gap-1.5 text-[0.8125rem] font-medium text-warning', className)}>
      <CloudUpload className="size-4 shrink-0" aria-hidden />
      {text ?? t('waiting')}
    </p>
  );
}

/**
 * Telefonda bekleyen tek adımlık işlemler (yeni arıza, izin/avans talebi...): ilgili listenin üstünde, sunucudaki
 * kayıtlardan ayrı gösterilir. Kayıt gidince kendiliğinden kalkar.
 */
export function PendingActionList({ kinds, note, className }: { kinds: ActionKind[]; note?: string; className?: string }) {
  const ops = usePendingActions().filter((o) => kinds.includes(o.kind));
  if (!ops.length) return null;
  return (
    <ul data-testid="pending-actions" className={cn('flex flex-col gap-2', className)}>
      {ops.map((o) => (
        <li key={o.clientId} className="flex flex-col gap-1 rounded-lg border border-warning/40 bg-warning-soft/50 p-3">
          <span className="font-medium break-words">{o.label}</span>
          <WaitingToSend text={note} />
        </li>
      ))}
    </ul>
  );
}
